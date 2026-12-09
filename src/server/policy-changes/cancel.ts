import { longDay } from "#/features/account/overview-model";
import { CANT_CHANGE_ONLINE } from "#/features/policy-changes/copy";
import { addDays } from "#/features/policy-changes/money";
import type { CancellationChange } from "#/features/policy-changes/request";
import { todayIso } from "#/features/quote/schemas/dates";
import { formatPounds } from "#/features/rating/money";
import { audit } from "#/server/audit/audit";
import type { Actor } from "#/server/auth/actor";
import { authUrls } from "#/server/auth/origins";
import {
  dueCancellations,
  loadPolicyForChange,
  lockPolicyChange,
  paidForPolicyPence,
  setPolicyCancelled,
  updatePolicyChange,
  type StoredPolicy,
} from "#/server/data/policy-change-rows";
import { latestVersion, writeVersion } from "#/server/data/policy-version-rows";
import { dropOfferedRenewal } from "#/server/data/renewal-rows";
import { getRatingTables } from "#/server/data/reference";
import type { Tx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { logSafeError } from "#/server/auth/errors";
import type { Db } from "#/server/data/job-rows";
import { withTx } from "#/server/db/tx";
import { queueEmail, runSoon } from "#/server/jobs/email";
import type { JobDeps } from "#/server/jobs/types";
import { getStripe, type StripeClient } from "#/server/payments/stripe";

import {
  cancellationLine,
  cancellationQuote,
  type CancellationFacts,
  type CancellationQuote,
} from "./cancellation";
import { withdrawStale } from "./apply";
import { cancellationRefusal } from "./eligibility";
import { currentYearPence } from "./price";
import { settleCancellation } from "./settle";

// Cancelling a policy (6.3d): quoted from the policy's rows when it's priced, again when it's
// confirmed, and again when the daily job applies it. A cooling-off cancellation is applied in
// Confirm's request; any other waits, scheduled, for the daily job the morning after its day.

export interface QuotedCancellation {
  facts: CancellationFacts;
  quote: CancellationQuote;
  line: string;
}

/** The cancellation's facts, read under the policy's lock */
async function factsFor(tx: Tx, stored: StoredPolicy, today: string) {
  const tables = await getRatingTables(tx, stored.ratingVersionId);
  const priceAfterPence = currentYearPence(stored, tables, today);
  if (priceAfterPence === null) return null;
  const facts: CancellationFacts = {
    purchasedOn: stored.purchasedOn,
    startsOn: stored.policy.startsOn,
    endsOn: stored.policy.endsOn,
    plan: stored.quote.paymentPlan === "monthly" ? "monthly" : "annual",
    priceAfterPence,
    paidPence: await paidForPolicyPence(tx, stored),
    hasClaim: stored.hasClaim,
    instalments: stored.instalments,
  };
  return facts;
}

/** Whether, and on what terms, the policy can be cancelled as asked today */
export async function quoteCancellation(
  tx: Tx,
  stored: StoredPolicy,
  change: CancellationChange,
  today: string,
): Promise<QuotedCancellation | { refused: string }> {
  const refusal = cancellationRefusal(stored, today);
  if (refusal) return { refused: refusal };
  const facts = await factsFor(tx, stored, today);
  if (!facts) return { refused: CANT_CHANGE_ONLINE };
  const quote = cancellationQuote(facts, change.endsOn, today);
  if ("refused" in quote) return quote;
  return { facts, quote, line: cancellationLine(facts, quote) };
}

const HOUR_MS = 60 * 60 * 1000;

/** Midnight in London at the start of `iso` */
export function londonMidnight(iso: string): Date {
  const utc = Date.parse(`${iso}T00:00:00Z`);
  // In summer time London's midnight is 23:00 UTC the day before
  const summer = new Date(utc - HOUR_MS);
  return todayIso(summer) === iso ? summer : new Date(utc);
}

/** The audit row's changes for a cancellation: codes, a day and pence, never names */
const auditChanges = (change: CancellationChange, quote: CancellationQuote) => ({
  reason: change.reason,
  ends_on: quote.endsOn,
  refund_pence: quote.refundPence,
  cooling_off: quote.coolingOff,
});

const policyUrl = (reference: string) =>
  `${authUrls(getAuthEnv()).baseURL}/account/policies/${reference}`;

interface CancellationInput {
  stored: StoredPolicy;
  change: CancellationChange;
  quote: CancellationQuote;
  changeId: string;
  actor: Actor | null;
  now: Date;
}

/** A confirmed cancellation waiting for its day (decision 5): no money moves yet */
export async function scheduleCancellation(tx: Tx, input: CancellationInput): Promise<number> {
  const { stored, change, quote, changeId, actor, now } = input;
  await updatePolicyChange(tx, changeId, { status: "scheduled" });
  await withdrawStale(tx, stored.policy.id, actor, null);
  // The policy won't be renewed while it's ending (6.3d decision 5, 6.3e decision 14)
  await dropOfferedRenewal(tx, stored.policy.id);
  await audit(tx, {
    actor,
    action: "policy.cancellation_scheduled",
    entityId: stored.policy.id,
    changes: auditChanges(change, quote),
  });
  return queueEmail(
    tx,
    {
      to: stored.customer.email,
      template: "cancellation_scheduled",
      params: {
        name: stored.customer.firstName,
        policyReference: stored.policy.reference,
        endsOn: longDay(quote.endsOn),
        refundLine:
          quote.refundPence > 0
            ? `We’ll refund ${formatPounds(quote.refundPence)} to your card then.`
            : "",
        url: policyUrl(stored.policy.reference),
      },
    },
    now,
  );
}

/**
 * The cancellation applied (decisions 3, 5, 10 to 12): the policy cancelled, a version with the
 * cancellation part and the money as it was, audit, the email, and the change marked applied. The
 * caller settles Stripe in the same transaction (settleCancellation). Cover stops at the end of
 * the last day, so cancelled_at is the next London midnight; in cooling-off it stops now.
 */
export async function cancelPolicy(
  tx: Tx,
  input: CancellationInput,
): Promise<{ version: number; emailJobId: number }> {
  const { stored, change, quote, changeId, actor, now } = input;
  const version = stored.policy.version + 1;
  const cancelledAt = quote.coolingOff ? now : londonMidnight(addDays(quote.endsOn, 1));
  await setPolicyCancelled(tx, stored.policy.id, cancelledAt, version);
  await withdrawStale(tx, stored.policy.id, actor, null);
  await dropOfferedRenewal(tx, stored.policy.id);
  const { money } = (await latestVersion(tx, stored.policy.id)).snapshot;
  await writeVersion(tx, stored.policy.id, version, changeId, now, money, {
    reason: change.reason,
    endsOn: quote.endsOn,
    refundPence: quote.refundPence,
    coolingOff: quote.coolingOff,
  });
  await audit(tx, {
    actor,
    action: "policy.cancelled",
    entityId: stored.policy.id,
    changes: auditChanges(change, quote),
  });
  // The refund as applied: the job quotes again on the last day, which can differ from Confirm's
  await updatePolicyChange(tx, changeId, {
    status: "applied",
    toVersion: version,
    appliedAt: now,
    amountPence: quote.refundPence,
    settlement: quote.refundPence > 0 ? "refund" : "none",
  });
  const emailJobId = await queueEmail(
    tx,
    {
      to: stored.customer.email,
      template: "policy_cancelled",
      params: {
        name: stored.customer.firstName,
        policyReference: stored.policy.reference,
        endsOn: longDay(quote.endsOn),
        refundLine:
          quote.refundPence > 0
            ? `We’ve refunded ${formatPounds(quote.refundPence)} to your card.`
            : "",
        url: policyUrl(stored.policy.reference),
      },
    },
    now,
  );
  return { version, emailJobId };
}

/** A scheduled cancellation withdrawn with Keep my policy (decision 5): nothing moves in Stripe */
export async function withdrawCancellation(
  tx: Tx,
  input: {
    stored: StoredPolicy;
    change: CancellationChange;
    changeId: string;
    refundPence: number;
    actor: Actor | null;
    now: Date;
  },
): Promise<number> {
  const { stored, change, changeId, refundPence, actor, now } = input;
  await updatePolicyChange(tx, changeId, { status: "withdrawn" });
  await audit(tx, {
    actor,
    action: "policy.cancellation_withdrawn",
    entityId: stored.policy.id,
    changes: {
      reason: change.reason,
      ends_on: change.endsOn,
      refund_pence: refundPence,
      cooling_off: false,
    },
  });
  return queueEmail(
    tx,
    {
      to: stored.customer.email,
      template: "cancellation_withdrawn",
      params: {
        name: stored.customer.firstName,
        policyReference: stored.policy.reference,
        url: policyUrl(stored.policy.reference),
      },
    },
    now,
  );
}

// ---- The daily job: apply the cancellations whose day has passed ----------------------------

export interface ScheduledRunResult {
  applied: number;
  /** The policy lapsed, was cancelled or ended before the day: nothing to apply */
  withdrawn: number;
  failed: number;
}

type Outcome = { kind: "applied"; emailJob: number } | { kind: "withdrawn" } | { kind: "skipped" };

/**
 * One due cancellation, in its own transaction: the change locked, then its policy (as Confirm
 * locks them). Quoted again as of its last day, then applied and settled; already applied (a
 * second run) is skipped, and a policy that moved on is withdrawn with no Stripe call.
 */
async function applyDue(
  db: Db,
  changeId: string,
  now: Date,
  stripe: () => StripeClient,
): Promise<Outcome> {
  return withTx(db, async (tx) => {
    const row = await lockPolicyChange(tx, changeId);
    if (!row || row.status !== "scheduled") return { kind: "skipped" };
    const change = row.request as CancellationChange;
    const stored = await loadPolicyForChange(tx, row.policyId);
    if (!stored || stored.policy.status !== "active" || stored.policy.endsOn < change.endsOn) {
      await updatePolicyChange(tx, changeId, {
        status: "withdrawn",
        failureReason: "policy_moved_on",
      });
      return { kind: "withdrawn" };
    }
    // Quoted on its last day, the day the customer chose: this row isn't a reason to refuse it
    const facts = await factsFor(tx, stored, change.endsOn);
    const quote =
      facts && cancellationQuote(facts, change.endsOn, change.endsOn, { applying: true });
    if (!facts || !quote || "refused" in quote) {
      throw new Error(`Scheduled cancellation ${changeId} no longer quotes`);
    }
    const input = { stored, change, quote, changeId, actor: null, now };
    const { emailJobId } = await cancelPolicy(tx, input);
    await settleCancellation(tx, changeId, stored, quote, facts.priceAfterPence, {
      stripe: stripe(),
      now,
    });
    return { kind: "applied", emailJob: emailJobId };
  });
}

/**
 * The `policies.scheduled_cancellations` daily job (decision 5): every scheduled cancellation
 * whose last day is before today (London) is applied, each in its own transaction, so one failure
 * doesn't stop the rest. A day missed is applied the next, with cancelled_at still the midnight
 * after its last day. Emails are sent after each commit; the caller throws when any failed.
 */
export async function runScheduledCancellations(
  db: Db,
  now: Date,
  deps: JobDeps,
): Promise<ScheduledRunResult> {
  const result: ScheduledRunResult = { applied: 0, withdrawn: 0, failed: 0 };
  let client: StripeClient | undefined;
  const stripe = () => (client ??= deps.stripe ?? getStripe());
  for (const { id } of await dueCancellations(db, todayIso(now))) {
    let outcome: Outcome;
    try {
      outcome = await applyDue(db, id, now, stripe);
    } catch (error) {
      result.failed++;
      console.error("[policy-changes] scheduled cancellation failed:", id, logSafeError(error));
      continue;
    }
    if (outcome.kind === "applied") {
      result.applied++;
      runSoon(db, outcome.emailJob, deps);
    } else if (outcome.kind === "withdrawn") {
      result.withdrawn++;
    }
  }
  return result;
}
