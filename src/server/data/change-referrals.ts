import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import { changeSummary } from "#/features/policy-changes/summary";
import { REASON_CODES_BY_PRODUCT, REASON_COPY, REASON_LABELS } from "#/features/rating/reason-copy";
import {
  CHANGE_GONE_STAFF,
  REFERRAL_DECIDED,
  type ChangeDecided,
  type ChangePrice,
  type ChangeReferralView,
} from "#/features/staff/referrals/types";
import { NOT_FRESH } from "#/features/staff/types";
import { ukDateFormat } from "#/lib/uk-date";
import type { ValidationFailure } from "#/lib/validation";
import { audit } from "#/server/audit/audit";
import { assertNoConflict, requireFresh, requirePermission, type Actor } from "#/server/auth/actor";
import { authUrls } from "#/server/auth/origins";
import { getAuthEnv } from "#/server/env";
import { queueEmail } from "#/server/jobs/email";
import { ineligible } from "#/server/policy-changes/eligibility";
import {
  auditLog,
  customers,
  policies,
  quoteItems,
  quotes,
  ratingVersions,
  users,
} from "#/server/db/schema";
import {
  reasonCodes,
  type CoverLevel,
  type Product,
  type ReasonCode,
} from "#/server/db/schema/values";
import { withTx, type Tx } from "#/server/db/tx";

import {
  changeContext,
  pendingFor,
  type ChangeContext,
  changeLines,
  confirmBy,
  findChange,
  historyOf,
  pounds,
  priceAsApproved,
  priceOf,
  staffReasonFor,
  summaryOf,
  VIEW_STATUSES,
} from "./change-referral-rows";
import { defineRead, defineWrite, rejected } from "./define";
import { notify } from "./notification-rows";
import { insertApprovals } from "./policy-approval-rows";
import { insertChangeDecision, updatePolicyChange } from "./policy-change-rows";

// Referred policy changes for staff (6.11b, decisions 7 to 11): the change page, the approve
// dialog's price preview, and the decide write. Never the staff member's own policies.

export const staffGetChangeReferral = defineRead(
  "referrals.read",
  z.object({ id: z.uuid() }),
  async (actor, { id }, db): Promise<ChangeReferralView> =>
    withTx(db, async (tx) => {
      const row = await findChange(tx, id);
      assertNoConflict(actor, row.customerId);
      const [policy] = await tx
        .select({
          reference: policies.reference,
          product: policies.product,
          coverLevel: policies.coverLevel,
          startsOn: policies.startsOn,
          endsOn: policies.endsOn,
          loadingPercent: policies.loadingPercent,
          paymentPlan: quotes.paymentPlan,
          ratingVersionId: quoteItems.ratingVersionId,
        })
        .from(policies)
        .innerJoin(quotes, eq(quotes.id, policies.quoteId))
        .innerJoin(quoteItems, eq(quoteItems.id, policies.quoteItemId))
        .where(eq(policies.id, row.policyId));
      const [owner] = await tx
        .select({
          firstName: customers.firstName,
          lastName: customers.lastName,
          phone: customers.phone,
          email: users.email,
        })
        .from(customers)
        .innerJoin(users, eq(users.id, customers.userId))
        .where(eq(customers.id, row.customerId));
      const [version] = await tx
        .select({ product: ratingVersions.product, version: ratingVersions.version })
        .from(ratingVersions)
        .where(eq(ratingVersions.id, policy!.ratingVersionId));
      const history = await historyOf(tx, id);
      const approved = history.find((h) => h.outcome === "quoted" && h.by !== "rater") ?? null;
      // A policy whose rows can't be rated (a test's bare one) still shows, unpriced
      const ctx = await changeContext(tx, row, new Date());
      const priced = ctx ? priceAsApproved(ctx, approved?.loadingPercent ?? 0) : null;
      const code = row.reasonCode as ReasonCode;
      const request = row.request as PolicyChangeRequest;
      const view: ChangeReferralView = {
        changeId: row.id,
        policyReference: policy!.reference,
        product: policy!.product as Product,
        status: (VIEW_STATUSES.includes(row.status)
          ? row.status
          : "abandoned") as ChangeReferralView["status"],
        summary: ctx ? summaryOf(ctx) : changeSummary(request),
        reasonCode: code,
        staffReason: ctx ? staffReasonFor(ctx, code) : REASON_LABELS[code],
        sentAt: row.createdAt,
        confirmBy: approved ? confirmBy(approved.at, policy!.endsOn) : null,
        customer: {
          name: `${owner!.firstName} ${owner!.lastName}`,
          email: owner!.email,
          mobile: owner!.phone,
        },
        change: ctx ? changeLines(ctx) : { now: [], asked: [] },
        policy: {
          coverLevel: policy!.coverLevel as CoverLevel,
          paymentPlan: policy!.paymentPlan === "monthly" ? "monthly" : "annual",
          startsOn: policy!.startsOn,
          endsOn: policy!.endsOn,
          lines: !ctx
            ? []
            : ctx.stored.product === "car"
              ? [...ctx.stored.driverNames.values()].map((name, i) =>
                  i === 0 ? `Main driver · ${name}` : `Named driver · ${name}`,
                )
              : [`Rebuild ${pounds(ctx.stored.property.rebuildCostPence)}`],
          loadingPercent: policy!.loadingPercent,
          approvals: (ctx?.stored.approvals ?? []).map(
            (a) => `${REASON_LABELS[a.reasonCode]} · +${a.loadingPercent}%`,
          ),
        },
        price: ctx ? priceOf(ctx, priced, `${version!.product} v${version!.version}`) : null,
        approvedLoading: approved?.loadingPercent ?? null,
        canApprove: code !== "vehicle_not_rated" && priced?.outcome === "quoted",
        history,
      };

      // One referral.change_viewed per person per change per 15 minutes (6.11's rule)
      const [recent] = await tx
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityType, "policy_change"),
            eq(auditLog.entityId, id),
            eq(auditLog.action, "referral.change_viewed"),
            eq(auditLog.actorUserId, actor.userId),
            sql`${auditLog.createdAt} > now() - interval '15 minutes'`,
          ),
        )
        .limit(1);
      if (!recent) await audit(tx, { actor, action: "referral.change_viewed", entityId: id });
      return view;
    }),
);

/** The approve dialog's price with a loading; null when the change can't be priced */
export const staffPreviewChangeReferral = defineRead(
  "referrals.decide",
  z.object({ changeId: z.uuid(), loadingPercent: z.number().int().min(0).max(100) }),
  async (actor, { changeId, loadingPercent }, db): Promise<ChangePrice | null> =>
    withTx(db, async (tx) => {
      const row = await findChange(tx, changeId);
      assertNoConflict(actor, row.customerId);
      const ctx = await changeContext(tx, row, new Date());
      if (!ctx) return null;
      const [version] = await tx
        .select({ product: ratingVersions.product, version: ratingVersions.version })
        .from(ratingVersions)
        .where(eq(ratingVersions.id, ctx.stored.ratingVersionId));
      return priceOf(
        ctx,
        priceAsApproved(ctx, loadingPercent),
        `${version!.product} v${version!.version}`,
      );
    }),
);

// Deciding a referred change (6.11b, decisions 8, 9 and 13)

const LOADING = "Enter a whole number from 0 to 100.";
const CHOOSE_REASON = "Choose a reason for this product.";
const note = z.string().trim().max(500, "Keep the note to 500 characters.").optional();
const changeDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approve"),
    changeId: z.uuid(),
    loadingPercent: z.number(LOADING).int(LOADING).min(0, LOADING).max(100, LOADING),
    note,
  }),
  z.object({
    decision: z.literal("decline"),
    changeId: z.uuid(),
    reasonCode: z.enum(reasonCodes, "Choose a reason."),
    note,
  }),
]);

/** Deciding needs a fresh sign-in, as 6.11's does: the page asks "Confirm it's you" and retries */
async function freshOrConfirm(actor: Actor): Promise<ValidationFailure | null> {
  requirePermission(actor, "referrals.decide");
  try {
    requireFresh(actor);
  } catch {
    return { code: "VALIDATION", message: NOT_FRESH, fields: {} };
  }
  return null;
}

const LONG_DAY = ukDateFormat({
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

export const staffDecideChangeReferral = defineWrite(
  changeDecisionSchema,
  { idempotent: { action: "referral.change_decide" }, before: freshOrConfirm },
  async (actor, input, tx): Promise<ChangeDecided | ReturnType<typeof rejected>> => {
    requirePermission(actor, "referrals.decide");
    const now = new Date();
    const found = await findChange(tx, input.changeId);
    assertNoConflict(actor, found.customerId);
    // The policy first, then the change: the order changePolicy takes them in (no deadlock)
    const ctx = await changeContext(tx, found, now, true);
    const row = await findChange(tx, input.changeId, true);
    if (row.status !== "referred") return rejected(REFERRAL_DECIDED);

    // Priced on the policy as it was sent: if the policy has changed, or can't be changed any more,
    // the change no longer waits (decision 8). Withdrawn here and reported, not rolled back.
    const gone =
      !ctx || ctx.stored.policy.version !== row.fromVersion || ineligible(ctx.stored, ctx.today);
    if (!ctx || gone) {
      await updatePolicyChange(tx, row.id, { status: "withdrawn", failureReason: "stale" });
      await audit(tx, {
        actor,
        action: "policy.change_withdrawn",
        entityId: row.policyId,
        changes: { change_id: row.id, reason: "stale" },
      });
      return { changeId: row.id, outcome: "withdrawn" };
    }

    const product = ctx.stored.product;
    let decisionId: number;
    if (input.decision === "decline") {
      if (!REASON_CODES_BY_PRODUCT[product].includes(input.reasonCode)) {
        return rejected(CHOOSE_REASON, { reasonCode: CHOOSE_REASON });
      }
      decisionId = await insertChangeDecision(tx, {
        policyChangeId: row.id,
        outcome: "declined",
        reasonCode: input.reasonCode,
        decidedBy: actor.userId,
        note: input.note ?? null,
      });
      await updatePolicyChange(tx, row.id, {
        status: "declined",
        outcome: "declined",
        reasonCode: input.reasonCode,
      });
    } else {
      if (row.reasonCode === "vehicle_not_rated") return rejected(CHANGE_GONE_STAFF);
      const priced = priceAsApproved(ctx, input.loadingPercent);
      if (!priced || priced.outcome !== "quoted") return rejected(CHANGE_GONE_STAFF);
      // The premium maximum, if approved, is approved up to the premium the handler priced
      const pending = pendingFor(ctx, priced.after.premiumPence) ?? [];
      decisionId = await insertChangeDecision(tx, {
        policyChangeId: row.id,
        outcome: "quoted",
        loadingPercent: input.loadingPercent,
        decidedBy: actor.userId,
        note: input.note ?? null,
      });
      await insertApprovals(tx, row.policyId, pending, {
        decisionId,
        loadingPercent: input.loadingPercent,
        sourceChangeId: row.id,
        liveFrom: null,
      });
      await updatePolicyChange(tx, row.id, { status: "approved", outcome: "quoted" });
    }

    await audit(tx, {
      actor,
      action:
        input.decision === "approve" ? "referral.change_approved" : "referral.change_declined",
      entityId: row.id,
      changes:
        input.decision === "approve"
          ? { loading_percent: input.loadingPercent, decision_id: decisionId }
          : { reason_code: input.reasonCode, decision_id: decisionId },
    });
    await tellCustomer(tx, ctx, input, now);
    return { changeId: row.id, outcome: input.decision === "approve" ? "approved" : "declined" };
  },
);

/** The bell and the email (decision 13): never a figure or a threshold, only the plain reason */
async function tellCustomer(
  tx: Tx,
  ctx: ChangeContext,
  input: z.infer<typeof changeDecisionSchema>,
  now: Date,
) {
  const { stored } = ctx;
  const [owner] = await tx
    .select({ userId: customers.userId })
    .from(customers)
    .where(eq(customers.id, stored.policy.customerId));
  const path = `/account/policies/${stored.policy.reference}`;
  const url = `${authUrls(getAuthEnv()).baseURL}${path}`;
  const approved = input.decision === "approve";
  await notify(tx, {
    userId: owner!.userId,
    type: "policy.change_reviewed",
    title: "Your change has been reviewed",
    body: approved ? "Good news: we can make your change." : "Sorry, we can’t make this change.",
    linkPath: path,
  });
  const common = {
    name: stored.customer.firstName,
    policyReference: stored.policy.reference,
    change: summaryOf(ctx),
    url,
  };
  const idempotencyKey = `change-decided:${input.changeId}`;
  if (input.decision === "approve") {
    const day = new Date(`${confirmBy(now, stored.policy.endsOn)}T12:00:00Z`);
    await queueEmail(tx, {
      to: stored.customer.email,
      template: "policy_change_approved",
      params: { ...common, confirmBy: LONG_DAY.format(day) },
      idempotencyKey,
    });
  } else {
    await queueEmail(tx, {
      to: stored.customer.email,
      template: "policy_change_declined",
      params: { ...common, reason: REASON_COPY[input.reasonCode].customer },
      idempotencyKey,
    });
  }
}
