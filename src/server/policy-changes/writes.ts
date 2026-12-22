import { z } from "zod";

import {
  CANT_CHANGE_ONLINE,
  CHANGE_GONE,
  CHANGE_WAITING,
  homeWarning,
  APPROVAL_EXPIRED,
  NEEDS_REVIEW,
  ONE_WAITING,
  STALE_NOTICE,
  PRICE_CHANGED,
} from "#/features/policy-changes/copy";
import type { CancellationChange, PolicyChangeRequest } from "#/features/policy-changes/request";
import { policyChangeSchema } from "#/features/policy-changes/schema";
import { todayIso } from "#/features/quote/schemas/dates";
import { REASON_COPY } from "#/features/rating/reason-copy";
import type { WriteResult } from "#/lib/validation";
import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { checkoutDb } from "#/server/data/checkout-rows";
import { defineWrite, type DataWrite, type WriteEnvelope } from "#/server/data/define";
import {
  activeHomeAddressLine,
  insertPolicyChange,
  loadPolicyForChange,
  lockMyPolicyChange,
  myChange,
  myChangePolicy,
  myPolicyId,
  openChangeFor,
  insertChangeDecision,
  updatePolicyChange,
  waitingChangeFor,
  type StoredPolicy,
} from "#/server/data/policy-change-rows";
import { policyReference } from "#/server/data/policies";
import { POLICY_CHANGE_PRICE_RULE } from "#/server/data/rate-limit-rules";
import { getRatingTables } from "#/server/data/reference";
import { audit } from "#/server/audit/audit";
import type { CoverLevel } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import { expireAtStripe } from "#/server/payments/expire-session";
import type { JobDeps } from "#/server/jobs/types";
import { getStripe, type StripeClient } from "#/server/payments/stripe";

import { changePolicy, sendChangeEmail } from "./apply";
import { expireApproval, underwritingFor } from "./approved";
import {
  cancelPolicy,
  quoteCancellation,
  scheduleCancellation,
  withdrawCancellation,
} from "./cancel";
import type { CancellationQuote } from "./cancellation";
import { changesNothing, ineligible, refusedChange } from "./eligibility";
import { coverLevelLines, offeredAddons, priceChange, type PricedChange } from "./price";
import { resolveChange } from "./resolve";
import { completeTopUp, settleApplied, settleCancellation, startTopUp } from "./settle";

// A customer's policy changes (6.3b, decisions 6, 7, 14 and 15): price one (writing the priced
// policy_changes row the dialog confirms), confirm it, or abandon it. Each is built per call, so
// its schema checks dates against `now`, and a test can pass the clock and Stripe client.

export interface PolicyChangeDeps {
  now?: Date;
  stripe?: StripeClient;
  /** The email runner's deps; tests hold the emails */
  jobs?: JobDeps;
}

export type PriceChangeResult =
  | {
      status: "priced";
      changeId: string;
      priceLine: string;
      settlement: "charge" | "refund" | "instalments" | "none";
      amountPence: number;
      homeWarning: string | null;
      /** A cover change's price line at each level, with the same add-ons and excess */
      levels: { coverLevel: CoverLevel; available: boolean; priceLine: string | null }[];
      /** A cover change's add-ons on offer, priced for a year */
      addons: { addon: string; annualPricePence: number }[];
      /** A cancellation's terms (6.3d): its end day, the days on offer and the refund */
      cancellation: CancellationQuote | null;
    }
  | { status: "refused"; message: string }
  /**
   * Only the change itself refers (6.11b, decision 1): it can be sent for review. The reason line
   * is the customer's (6.11's REASON_COPY), never a threshold.
   */
  | { status: "review"; message: string; reasonLine: string }
  /** Nothing would change (decision 13's dialog opens on the current cover): no row, no Confirm */
  | {
      status: "unchanged";
      levels: { coverLevel: CoverLevel; available: boolean; priceLine: string | null }[];
      addons: { addon: string; annualPricePence: number }[];
    };

export type ConfirmChangeResult =
  | { status: "applied" }
  /** A cancellation for a later day (6.3d, decision 5): it waits, and can be undone */
  | { status: "scheduled"; endsOn: string }
  | { status: "pay"; clientSecret: string }
  | { status: "refused"; message: string; priceLine?: string };

/** A refused attempt's row: what was asked, the outcome, and no money */
async function recordRefused(
  tx: Tx,
  stored: StoredPolicy,
  change: PolicyChangeRequest,
  priced: Extract<PricedChange, { outcome: "referred" | "declined" }>,
): Promise<void> {
  await insertPolicyChange(tx, {
    policyId: stored.policy.id,
    customerId: stored.policy.customerId,
    kind: change.kind,
    request: change,
    fromVersion: stored.policy.version,
    oldAnnualPence: stored.policy.annualPremiumPence,
    newAnnualPence: stored.policy.annualPremiumPence,
    priceBeforePence: 0,
    priceAfterPence: 0,
    outcome: priced.outcome,
    reasonCode: priced.reasonCode,
    settlement: "none",
    amountPence: 0,
    status: "refused",
  });
}

/** A referral only the change caused can be sent for review (6.11b, decision 1) */
function reviewable(
  priced: Extract<PricedChange, { outcome: "referred" | "declined" }>,
): Extract<PriceChangeResult, { status: "review" }> | null {
  if (priced.outcome !== "referred" || priced.side !== "after" || !priced.reasonCode) return null;
  return {
    status: "review",
    message: NEEDS_REVIEW,
    reasonLine: REASON_COPY[priced.reasonCode].customer,
  };
}

/** Price a change inside the caller's transaction (7.5): the dialog's write and Kerbie's tool */
export async function priceChangeIn(
  tx: Tx,
  actor: Actor,
  { reference, change }: { reference: string; change: PolicyChangeRequest },
  today: string,
): Promise<PriceChangeResult> {
  if (!actor.customerId) throw new AuthzError("NOT_FOUND");
  const policyId = await myPolicyId(tx, reference, actor.customerId);
  if (!policyId) throw new AuthzError("NOT_FOUND");
  const stored = await loadPolicyForChange(tx, policyId);
  if (!stored) return { status: "refused", message: CANT_CHANGE_ONLINE };
  if (change.kind === "cancellation") {
    const quoted = await quoteCancellation(tx, stored, change, today);
    if ("refused" in quoted) return { status: "refused", message: quoted.refused };
    const { quote, facts, line } = quoted;
    const settlement = quote.refundPence > 0 ? "refund" : "none";
    const changeId = await insertPolicyChange(tx, {
      policyId: stored.policy.id,
      customerId: stored.policy.customerId,
      kind: "cancellation",
      // The day it really ends: today in cooling-off, whatever was asked
      request: { ...change, endsOn: quote.endsOn },
      fromVersion: stored.policy.version,
      oldAnnualPence: stored.policy.annualPremiumPence,
      newAnnualPence: stored.policy.annualPremiumPence,
      priceBeforePence: facts.priceAfterPence,
      priceAfterPence: facts.priceAfterPence,
      outcome: "quoted",
      settlement,
      amountPence: quote.refundPence,
    });
    return {
      status: "priced",
      changeId,
      priceLine: line,
      settlement,
      amountPence: quote.refundPence,
      homeWarning: null,
      levels: [],
      addons: [],
      cancellation: quote,
    };
  }
  const tables = await getRatingTables(tx, stored.ratingVersionId);
  const notNow = ineligible(stored, today);
  if (notNow) return { status: "refused", message: notNow };
  const resolved = await resolveChange(tx, change);
  if ("refused" in resolved) return { status: "refused", message: resolved.refused };
  const refusal = await refusedChange(tx, stored, resolved, tables, today);
  if (refusal) return { status: "refused", message: refusal };
  if (changesNothing(stored, resolved)) {
    return {
      status: "unchanged",
      levels: resolved.kind === "cover" ? coverLevelLines(stored, resolved, tables, today) : [],
      addons: change.kind === "cover" ? offeredAddons(stored, tables, today) : [],
    };
  }

  const priced = priceChange(stored, resolved, tables, today);
  if (priced.outcome !== "quoted") {
    await recordRefused(tx, stored, change, priced);
    return reviewable(priced) ?? { status: "refused", message: CANT_CHANGE_ONLINE };
  }
  const changeId = await insertPolicyChange(tx, {
    policyId: stored.policy.id,
    customerId: stored.policy.customerId,
    kind: change.kind,
    request: change,
    fromVersion: stored.policy.version,
    oldAnnualPence: priced.oldAnnualPence,
    newAnnualPence: priced.newAnnualPence,
    priceBeforePence: priced.before.totalPence,
    priceAfterPence: priced.after.totalPence,
    outcome: "quoted",
    settlement: priced.settlement,
    amountPence: priced.amountPence,
  });
  const home =
    change.kind === "address"
      ? await activeHomeAddressLine(tx, stored.policy.customerId, today)
      : null;
  return {
    status: "priced",
    changeId,
    priceLine: priced.priceLine,
    settlement: priced.settlement,
    amountPence: priced.amountPence,
    homeWarning: home ? homeWarning(home) : null,
    levels: resolved.kind === "cover" ? coverLevelLines(stored, resolved, tables, today) : [],
    addons: change.kind === "cover" ? offeredAddons(stored, tables, today) : [],
    cancellation: null,
  };
}

async function price(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: PolicyChangeDeps = {},
): Promise<WriteResult<PriceChangeResult>> {
  const now = deps.now ?? new Date();
  const today = todayIso(now);
  const write = defineWrite<{ reference: string; change: PolicyChangeRequest }, PriceChangeResult>(
    z.object({ reference: policyReference, change: policyChangeSchema(today) }),
    { limit: { action: "policy.change_price", rule: POLICY_CHANGE_PRICE_RULE } },
    (actor, input, tx) => priceChangeIn(tx, actor, input, today),
  );
  return write(actor, raw, ctx);
}

/**
 * Confirm a priced change inside the caller's transaction (7.5): the dialog's write and
 * confirmKerbieAction. The change email's job is returned, to send once the caller commits.
 */
export async function confirmChangeIn(
  tx: Tx,
  actor: Actor,
  changeId: string,
  deps: { now: Date; stripe?: StripeClient },
): Promise<{ result: ConfirmChangeResult; emailJobId: number | null }> {
  const { now } = deps;
  const today = todayIso(now);
  let emailJobId: number | null = null;
  const result = await (async (): Promise<ConfirmChangeResult> => {
    if (!actor.customerId) throw new AuthzError("NOT_FOUND");
    const row = await lockMyPolicyChange(tx, changeId, actor.customerId);
    if (!row) throw new AuthzError("NOT_FOUND");
    if (row.status === "applied") return { status: "applied" };
    if (row.kind === "cancellation" && row.status === "scheduled") {
      return { status: "scheduled", endsOn: (row.request as CancellationChange).endsOn };
    }
    if (row.status !== "priced") return { status: "refused", message: CHANGE_GONE };

    const stored = await loadPolicyForChange(tx, row.policyId);
    if (row.kind === "cancellation") {
      const change = row.request as CancellationChange;
      const quoted = stored ? await quoteCancellation(tx, stored, change, today) : null;
      if (!stored || !quoted || "refused" in quoted) {
        await updatePolicyChange(tx, changeId, { status: "abandoned", failureReason: "refused" });
        const message = quoted && "refused" in quoted ? quoted.refused : CANT_CHANGE_ONLINE;
        return { status: "refused", message };
      }
      const { quote, facts, line } = quoted;
      // Quoted again under the policy's lock: a refund or day that moved is shown again
      if (
        stored.policy.version !== row.fromVersion ||
        quote.refundPence !== row.amountPence ||
        quote.endsOn !== change.endsOn
      ) {
        await updatePolicyChange(tx, changeId, {
          status: "abandoned",
          failureReason: "price_changed",
        });
        return { status: "refused", message: PRICE_CHANGED, priceLine: line };
      }
      const input = { stored, change, quote, changeId, actor, now };
      if (!quote.coolingOff) {
        emailJobId = await scheduleCancellation(tx, input);
        return { status: "scheduled", endsOn: quote.endsOn };
      }
      ({ emailJobId } = await cancelPolicy(tx, input));
      await settleCancellation(tx, changeId, stored, quote, facts.priceAfterPence, {
        stripe: deps.stripe ?? getStripe(),
        now,
      });
      return { status: "applied" };
    }
    // The stored request is resolved again: a catalogue row can be withdrawn since it was priced
    const resolved = await resolveChange(tx, row.request as PolicyChangeRequest);
    const change = "refused" in resolved ? null : resolved;
    const tables = stored ? await getRatingTables(tx, stored.ratingVersionId) : null;
    const refusal =
      stored && tables && change
        ? (ineligible(stored, today) ?? (await refusedChange(tx, stored, change, tables, today)))
        : CANT_CHANGE_ONLINE;
    if (!stored || !tables || !change || refusal) {
      await updatePolicyChange(tx, changeId, { status: "abandoned", failureReason: "refused" });
      return { status: "refused", message: refusal ?? CANT_CHANGE_ONLINE };
    }

    // Priced again under the policy's lock: anything that moved since the dialog's price is
    // refused with today's line (decision 14). An approved referral prices with its approval.
    const underwriting = await underwritingFor(tx, row.approvedChangeId, stored.policy, today);
    if (underwriting === "gone") {
      await updatePolicyChange(tx, changeId, { status: "abandoned", failureReason: "refused" });
      return { status: "refused", message: CHANGE_GONE };
    }
    const priced = priceChange(stored, change, tables, today, underwriting);
    if (priced.outcome !== "quoted") {
      await updatePolicyChange(tx, changeId, { status: "abandoned", failureReason: "refused" });
      return { status: "refused", message: CANT_CHANGE_ONLINE };
    }
    if (
      stored.policy.version !== row.fromVersion ||
      priced.newAnnualPence !== row.newAnnualPence ||
      priced.amountPence !== row.amountPence ||
      priced.settlement !== row.settlement
    ) {
      await updatePolicyChange(tx, changeId, {
        status: "abandoned",
        failureReason: "price_changed",
      });
      return { status: "refused", message: PRICE_CHANGED, priceLine: priced.priceLine };
    }

    // One change waits for its top-up at a time (decision 7): the dialog offers to finish it
    const open = await openChangeFor(tx, stored.policy.id);
    if (open && open.id !== changeId) {
      await updatePolicyChange(tx, changeId, { status: "abandoned", failureReason: "waiting" });
      return { status: "refused", message: CHANGE_WAITING };
    }
    const settleDeps = { stripe: deps.stripe ?? getStripe(), now };
    if (priced.settlement === "charge") {
      const { clientSecret } = await startTopUp(tx, changeId, stored, change, priced, settleDeps);
      return { status: "pay", clientSecret };
    }
    ({ emailJobId } = await changePolicy(tx, {
      stored,
      change,
      priced,
      changeId,
      actor,
      now,
      approvedChangeId: row.approvedChangeId,
    }));
    await settleApplied(tx, changeId, stored, priced, settleDeps);
    return { status: "applied" };
  })();
  return { result, emailJobId };
}

async function confirm(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: PolicyChangeDeps = {},
): Promise<WriteResult<ConfirmChangeResult>> {
  const now = deps.now ?? new Date();
  let emailJobId: number | null = null;
  const write = defineWrite<{ changeId: string }, ConfirmChangeResult>(
    z.object({ changeId: z.uuid() }),
    { idempotent: { action: "policy.change_confirm" } },
    async (actor, { changeId }, tx) => {
      const out = await confirmChangeIn(tx, actor, changeId, { now, stripe: deps.stripe });
      emailJobId = out.emailJobId;
      return out.result;
    },
  );
  const result = await write(actor, raw, ctx);
  // After the commit, so the email never goes for a change that rolled back
  if (result.ok) sendChangeEmail(emailJobId, deps.jobs);
  return result;
}

/** Abandon a priced change, or one waiting for its top-up, inside the caller's transaction (7.5) */
export async function abandonChangeIn(
  tx: Tx,
  actor: Actor,
  changeId: string,
  deps: { stripe?: StripeClient } = {},
): Promise<{ status: "abandoned" }> {
  if (!actor.customerId) throw new AuthzError("NOT_FOUND");
  const row = await lockMyPolicyChange(tx, changeId, actor.customerId);
  if (!row) throw new AuthzError("NOT_FOUND");
  // A top-up Stripe already has paid stays waiting: its webhook applies the change
  if (row.status === "awaiting_payment" && row.stripeSessionId) {
    const at = await expireAtStripe(deps.stripe ?? getStripe(), row.stripeSessionId);
    if (at === "complete") return { status: "abandoned" };
  }
  if (row.status === "priced" || row.status === "awaiting_payment") {
    await updatePolicyChange(tx, changeId, { status: "abandoned" });
  }
  return { status: "abandoned" };
}

async function abandon(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: PolicyChangeDeps = {},
): Promise<WriteResult<{ status: "abandoned" }>> {
  const write = defineWrite<{ changeId: string }, { status: "abandoned" }>(
    z.object({ changeId: z.uuid() }),
    {},
    (actor, { changeId }, tx) => abandonChangeIn(tx, actor, changeId, deps),
  );
  return write(actor, raw, ctx);
}

/**
 * Keep my policy (6.3d, decision 5): a scheduled cancellation is withdrawn, with audit and an
 * email. Anything else (already withdrawn, applied, or not a cancellation) changes nothing.
 */
async function keep(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: PolicyChangeDeps = {},
): Promise<WriteResult<{ status: "withdrawn" }>> {
  const now = deps.now ?? new Date();
  let emailJobId: number | null = null;
  const write = defineWrite<{ changeId: string }, { status: "withdrawn" }>(
    z.object({ changeId: z.uuid() }),
    { idempotent: { action: "policy.cancellation_withdraw" } },
    async (actor, { changeId }, tx) => {
      if (!actor.customerId) throw new AuthzError("NOT_FOUND");
      const row = await lockMyPolicyChange(tx, changeId, actor.customerId);
      if (!row) throw new AuthzError("NOT_FOUND");
      if (row.kind !== "cancellation" || row.status !== "scheduled") return { status: "withdrawn" };
      const stored = await loadPolicyForChange(tx, row.policyId);
      if (!stored) return { status: "withdrawn" };
      emailJobId = await withdrawCancellation(tx, {
        stored,
        change: row.request as CancellationChange,
        changeId,
        refundPence: row.amountPence,
        actor,
        now,
      });
      return { status: "withdrawn" };
    },
  );
  const result = await write(actor, raw, ctx);
  if (result.ok) sendChangeEmail(emailJobId, deps.jobs);
  return result;
}

export type SendForReviewResult =
  | { status: "sent"; changeId: string }
  | { status: "refused"; message: string };

/**
 * Send for review (6.11b, decision 2): the change is priced again under the policy's lock and, if
 * only the change itself still refers, waits in the referral queue with the rater's decision.
 */
/** Send a referred change for review inside the caller's transaction (7.5) */
export async function sendForReviewIn(
  tx: Tx,
  actor: Actor,
  { reference, change }: { reference: string; change: PolicyChangeRequest },
  today: string,
): Promise<SendForReviewResult> {
  if (!actor.customerId) throw new AuthzError("NOT_FOUND");
  const policyId = await myPolicyId(tx, reference, actor.customerId);
  if (!policyId) throw new AuthzError("NOT_FOUND");
  const stored = await loadPolicyForChange(tx, policyId);
  if (!stored || change.kind === "cancellation") {
    return { status: "refused", message: CANT_CHANGE_ONLINE };
  }
  const tables = await getRatingTables(tx, stored.ratingVersionId);
  const notNow = ineligible(stored, today);
  if (notNow) return { status: "refused", message: notNow };
  const resolved = await resolveChange(tx, change);
  if ("refused" in resolved) return { status: "refused", message: resolved.refused };
  const refusal = await refusedChange(tx, stored, resolved, tables, today);
  if (refusal) return { status: "refused", message: refusal };
  if (changesNothing(stored, resolved)) {
    return { status: "refused", message: CANT_CHANGE_ONLINE };
  }
  const priced = priceChange(stored, resolved, tables, today);
  if (priced.outcome === "quoted" || !reviewable(priced) || !priced.reasonCode) {
    return { status: "refused", message: CANT_CHANGE_ONLINE };
  }
  // An approval not confirmed in time no longer holds the place (checkpoint review 2)
  await expireApproval(tx, stored, today);
  if (await waitingChangeFor(tx, stored.policy.id)) {
    return { status: "refused", message: ONE_WAITING };
  }
  const changeId = await insertPolicyChange(tx, {
    policyId: stored.policy.id,
    customerId: stored.policy.customerId,
    kind: change.kind,
    request: change,
    fromVersion: stored.policy.version,
    oldAnnualPence: stored.policy.annualPremiumPence,
    newAnnualPence: stored.policy.annualPremiumPence,
    priceBeforePence: 0,
    priceAfterPence: 0,
    outcome: "referred",
    reasonCode: priced.reasonCode,
    settlement: "none",
    amountPence: 0,
    status: "referred",
  });
  // The rater's decision, as a referred quote item has one (decided_by null)
  await insertChangeDecision(tx, {
    policyChangeId: changeId,
    outcome: "referred",
    reasonCode: priced.reasonCode,
  });
  await audit(tx, {
    actor,
    action: "policy.change_referred",
    entityId: stored.policy.id,
    changes: { change_id: changeId, kind: change.kind, reason_code: priced.reasonCode },
  });
  return { status: "sent", changeId };
}

async function sendForReview(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: PolicyChangeDeps = {},
): Promise<WriteResult<SendForReviewResult>> {
  const now = deps.now ?? new Date();
  const today = todayIso(now);
  const write = defineWrite<
    { reference: string; change: PolicyChangeRequest },
    SendForReviewResult
  >(
    z.object({ reference: policyReference, change: policyChangeSchema(today) }),
    { idempotent: { action: "policy.change_review" } },
    (actor, input, tx) => sendForReviewIn(tx, actor, input, today),
  );
  return write(actor, raw, ctx);
}

/** Withdraw a change waiting for review or approved (6.11b, decision 4) */
async function withdrawChange(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
): Promise<WriteResult<{ status: "withdrawn" }>> {
  const write = defineWrite<{ changeId: string }, { status: "withdrawn" }>(
    z.object({ changeId: z.uuid() }),
    {},
    async (actor, { changeId }, tx) => {
      if (!actor.customerId) throw new AuthzError("NOT_FOUND");
      const row = await lockMyPolicyChange(tx, changeId, actor.customerId);
      if (!row) throw new AuthzError("NOT_FOUND");
      if (row.status !== "referred" && row.status !== "approved") return { status: "withdrawn" };
      await updatePolicyChange(tx, changeId, { status: "withdrawn", failureReason: "customer" });
      await audit(tx, {
        actor,
        action: "policy.change_withdrawn",
        entityId: row.policyId,
        changes: { change_id: changeId, reason: "customer" },
      });
      return { status: "withdrawn" };
    },
  );
  return write(actor, raw, ctx);
}

/**
 * Confirm change on an approved referral (6.11b, decision 10): the approved request, locked, priced
 * for today with the handler's approvals and loading, as an ordinary `priced` row that points back
 * at it. Confirm, the top-up and abandoning all work on that row, so the approval itself stays
 * until it's applied or expires.
 */
async function priceApproved(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: PolicyChangeDeps = {},
): Promise<WriteResult<PriceChangeResult>> {
  const now = deps.now ?? new Date();
  const today = todayIso(now);
  const write = defineWrite<{ changeId: string }, PriceChangeResult>(
    z.object({ changeId: z.uuid() }),
    { limit: { action: "policy.change_price", rule: POLICY_CHANGE_PRICE_RULE } },
    async (actor, { changeId }, tx) => {
      if (!actor.customerId) throw new AuthzError("NOT_FOUND");
      // The policy first, then the change: the order changePolicy takes them in (no deadlock)
      const owner = await myChangePolicy(tx, changeId, actor.customerId);
      if (!owner) throw new AuthzError("NOT_FOUND");
      const stored = await loadPolicyForChange(tx, owner.policyId);
      const row = await lockMyPolicyChange(tx, changeId, actor.customerId);
      if (!row) throw new AuthzError("NOT_FOUND");
      if (row.status !== "approved") return { status: "refused", message: CHANGE_GONE };
      if (!stored) return { status: "refused", message: CANT_CHANGE_ONLINE };
      if (await expireApproval(tx, stored, today)) {
        return { status: "refused", message: APPROVAL_EXPIRED };
      }
      if (stored.policy.version !== row.fromVersion) {
        await updatePolicyChange(tx, row.id, { status: "withdrawn", failureReason: "stale" });
        return { status: "refused", message: STALE_NOTICE };
      }
      const notNow = ineligible(stored, today);
      if (notNow) return { status: "refused", message: notNow };
      const request = row.request as PolicyChangeRequest;
      const resolved = await resolveChange(tx, request);
      if ("refused" in resolved) return { status: "refused", message: resolved.refused };
      const tables = await getRatingTables(tx, stored.ratingVersionId);
      const refusal = await refusedChange(tx, stored, resolved, tables, today);
      if (refusal) return { status: "refused", message: refusal };

      const underwriting = await underwritingFor(tx, row.id, stored.policy, today);
      if (underwriting === "gone") return { status: "refused", message: CHANGE_GONE };
      const priced = priceChange(stored, resolved, tables, today, underwriting);
      if (priced.outcome !== "quoted") {
        // A rule the handler didn't see (a birthday while it waited): it can be sent again
        const review = reviewable(priced);
        if (review) {
          await updatePolicyChange(tx, row.id, {
            status: "abandoned",
            failureReason: "referred_again",
          });
          return review;
        }
        return { status: "refused", message: CANT_CHANGE_ONLINE };
      }
      const pricedId = await insertPolicyChange(tx, {
        policyId: stored.policy.id,
        customerId: stored.policy.customerId,
        kind: request.kind,
        request,
        fromVersion: stored.policy.version,
        oldAnnualPence: priced.oldAnnualPence,
        newAnnualPence: priced.newAnnualPence,
        priceBeforePence: priced.before.totalPence,
        priceAfterPence: priced.after.totalPence,
        outcome: "quoted",
        settlement: priced.settlement,
        amountPence: priced.amountPence,
        approvedChangeId: row.id,
      });
      return {
        status: "priced",
        changeId: pricedId,
        priceLine: priced.priceLine,
        settlement: priced.settlement,
        amountPence: priced.amountPence,
        homeWarning: null,
        levels: [],
        addons: [],
        cancellation: null,
      };
    },
  );
  return write(actor, raw, ctx);
}

const asWrite = <F>(fn: F) =>
  Object.assign(fn as F & object, { access: "signed_in" as const, kind: "write" as const });

export const priceMyPolicyChange: DataWrite<PriceChangeResult> & typeof price = asWrite(price);
export const confirmMyPolicyChange: DataWrite<ConfirmChangeResult> & typeof confirm =
  asWrite(confirm);
export const abandonMyPolicyChange: DataWrite<{ status: "abandoned" }> & typeof abandon =
  asWrite(abandon);
export const keepMyPolicy: DataWrite<{ status: "withdrawn" }> & typeof keep = asWrite(keep);
export const sendMyChangeForReview: DataWrite<SendForReviewResult> & typeof sendForReview =
  asWrite(sendForReview);
export const priceMyApprovedChange: DataWrite<PriceChangeResult> & typeof priceApproved =
  asWrite(priceApproved);
export const withdrawMyChange: DataWrite<{ status: "withdrawn" }> & typeof withdrawChange =
  asWrite(withdrawChange);

/**
 * Back on the policy page with a top-up waiting (decision 7): asks Stripe whether its session is
 * paid and, if so, applies the change as checkout.session.completed would. The page doesn't wait
 * for the webhook, which may be late, or (on a PR preview) never come. Idempotent with the webhook.
 */
export async function checkMyTopUp(
  actor: Actor | null,
  raw: unknown,
  deps: PolicyChangeDeps = {},
): Promise<{ status: string }> {
  if (!actor?.customerId) throw new AuthzError("NOT_FOUND");
  const parsed = z.object({ changeId: z.uuid() }).safeParse(raw);
  if (!parsed.success) throw new AuthzError("NOT_FOUND");
  const { changeId } = parsed.data;
  const db = checkoutDb();
  const row = await myChange(db, changeId, actor.customerId);
  if (!row) throw new AuthzError("NOT_FOUND");
  if (row.status === "awaiting_payment" && row.stripeSessionId) {
    await completeTopUp(row.stripeSessionId, {
      stripe: deps.stripe ?? getStripe(),
      now: deps.now ?? new Date(),
      jobs: deps.jobs,
    });
  }
  return { status: (await myChange(db, changeId, actor.customerId))!.status };
}
