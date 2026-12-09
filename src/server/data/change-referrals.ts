import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import { changeSummary } from "#/features/policy-changes/summary";
import { REASON_LABELS } from "#/features/rating/reason-copy";
import type { ChangePrice, ChangeReferralView } from "#/features/staff/referrals/types";
import { audit } from "#/server/audit/audit";
import { assertNoConflict } from "#/server/auth/actor";
import {
  auditLog,
  customers,
  policies,
  quoteItems,
  quotes,
  ratingVersions,
  users,
} from "#/server/db/schema";
import type { CoverLevel, Product, ReasonCode } from "#/server/db/schema/values";
import { withTx } from "#/server/db/tx";

import {
  changeContext,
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
import { defineRead } from "./define";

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
      const ctx = await changeContext(tx, row, new Date()).catch(() => null);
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
      const ctx = await changeContext(tx, row, new Date()).catch(() => null);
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
