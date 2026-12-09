import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { claimablePolicy } from "#/features/claims/incident";
import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import { changeSummary } from "#/features/policy-changes/summary";
import { todayIso } from "#/features/quote/schemas/dates";
import { REASON_COPY } from "#/features/rating/reason-copy";
import type { ReasonCode } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import { coolingOffLastDay, monthlyEndDays } from "#/server/policy-changes/cancellation";
import { renewalDays } from "#/server/renewals/renewal";
import { AuthzError } from "#/server/auth/errors";
import {
  drivers,
  payments,
  policies,
  policyChanges,
  policyVersions,
  quotes,
  vehicleCatalogue,
} from "#/server/db/schema";

import type { ClaimSummary } from "./claims";
import type { Db } from "#/server/db/client";

import { confirmBy } from "./change-referral-rows";
import { defineRead } from "./define";
import { approvalDecisionOf } from "./policy-change-rows";
import { latestVersion } from "./policy-version-rows";
import { renewalState, type RenewalState } from "./renewal-rows";
import { reviewSummaryOf, type ReviewSummary } from "./review-rows";
import { claimSummaryColumns, labelsFor } from "./summaries";

// The signed-in customer's own policies (4.5). Every query filters by actor.customerId, so someone
// else's policy is indistinguishable from a missing one.

export interface PolicySummary {
  id: string;
  reference: string;
  product: string;
  coverLevel: string;
  status: string;
  startsOn: string;
  endsOn: string;
}

/** What a policy insures, for the Overview's rows (6.1, decision 5); null with no detail row */
export type PolicyLabel =
  | { kind: "car"; plate: string | null; make: string; model: string }
  | { kind: "home"; line1: string; town: string }
  | null;

/**
 * A listed policy, whether it's paid monthly by a Stripe subscription (5.6b, decision 9), the
 * car + home bundle it was bought in, with the saving that quote gave (5.7b), the saving an
 * earlier policy earned it (6.1b), what it insures and its yearly premium (6.1)
 */
export type PolicyListItem = PolicySummary & {
  monthly: boolean;
  /**
   * `savingPence` is the bundle's whole saving; `ownSavingPence` this policy's share of it, which it
   * keeps until renewal when the other policy is cancelled (6.3d, decision 8)
   */
  bundle: { id: string; savingPence: number; ownSavingPence: number } | null;
  /** Bought while `policyId`, the other product, was active: 8% off this one (6.1b) */
  earnedBy: { policyId: string; savingPence: number } | null;
  label: PolicyLabel;
  annualPremiumPence: number;
  /** The London day it was bought: its documents' date (6.2, decision 5) */
  boughtOn: string;
  /** Renewed, the new year not started yet: its first day ("Renewed: starts …", 6.3e) */
  renewedStartsOn: string | null;
  /** The policy this one renews (6.3e): the Overview counts the two years as one until it starts */
  renewalOfPolicyId: string | null;
  /** Its year as paid, with IPT, as the policy page's "A year" (6.3e) */
  annualTotalPence: number;
};

/** The insured car, as policy detail and the documents show it (6.2) */
export interface PolicyCar {
  /** Null for a car entered by hand; Change car compares against it (6.3c) */
  catalogueVariantId: string | null;
  make: string;
  model: string;
  variant: string;
  year: number;
  registration: string | null;
  valuePence: number;
  usage: string;
}

/** A driver on a car policy; `relationship` is null for the main driver and pre-5.7c rows */
export interface PolicyDriver {
  id: string;
  firstName: string;
  lastName: string;
  isMain: boolean;
  licenceYears: number;
  relationship: string | null;
}

/** The insured home (6.2) */
export interface PolicyHome {
  addressLine1: string;
  addressLine2: string | null;
  town: string;
  postcode: string;
  propertyType: string;
  yearBuilt: number;
  bedrooms: number;
  rebuildCostPence: number;
  contentsValuePence: number;
  valuablesPence: number | null;
  /** The security answers, which Update security opens on (6.3c); null where never asked */
  lockType: string;
  windowLocks: string | null;
  alarmType: string | null;
  hasSmokeAlarm: boolean;
}

/**
 * One policy, for its detail page and its certificate and schedule (6.2, decisions 3–8). What it
 * insures is the quote item's snapshot, which no later quote changes.
 */
export type PolicyDetail = PolicySummary & {
  /** The customer's review of this policy (6.7), or null */
  review: ReviewSummary | null;
  annualPremiumPence: number;
  /**
   * The policy's year as paid, with IPT: its premium at its quote's IPT rate. The page's "A year"
   * and Review renewal's "This year" (6.3e, Damion's manual check: they showed two figures)
   */
  annualTotalPence: number;
  compulsoryExcessPence: number;
  voluntaryExcessPence: number;
  autoRenew: boolean;
  /** The London day it was bought: the documents' date until policy_versions (6.3) */
  boughtOn: string;
  /** The London day it was cancelled; null unless cancelled */
  cancelledOn: string | null;
  policyholder: {
    firstName: string;
    lastName: string;
    addressLine1: string;
    addressLine2: string | null;
    town: string;
    postcode: string;
  };
  car: PolicyCar | null;
  /** Main driver first */
  drivers: PolicyDriver[];
  home: PolicyHome | null;
  /** The chosen tier's yearly premium, before any saving and add-ons */
  coverPremiumPence: number;
  addons: { addon: string; annualPricePence: number }[];
  /** This policy's part of its quote's saving: a same-quote bundle's share, or one an earlier policy earned (6.1b) */
  saving: { kind: "bundle" | "earned"; pence: number } | null;
  bundled: boolean;
  /**
   * Monthly: the instalment, which covers every live policy on the quote; `shared` while a bundle's
   * other policy is still on it (6.3d: a cancelled one's share comes off the instalments)
   */
  plan: { kind: "monthly"; instalmentPence: number; shared: boolean } | { kind: "annual" };
  /** The quote it was bought from, with what was paid for it in a year, IPT included */
  quote: { reference: string; totalPence: number };
  claims: ClaimSummary[];
  /** "Start a claim" (6.4, decision 5): shown when cover is running; a draft opens where it was left */
  claim: { eligible: boolean; draftReference: string | null };
  /** What "Make a change" needs (6.3b) */
  changes: PolicyChanges;
  /** Review renewal and the dates card (6.3e); null when there's nothing to show */
  renewal: PolicyRenewal;
  /** The policy this one renews: the page links back to it (6.3e) */
  renewalOf: { reference: string } | null;
};

/** A policy's renewal as the page shows it (6.3e, decisions 5 to 7) */
export type PolicyRenewal =
  /** More than 30 days out: the choice only, and when the price comes */
  | { stage: "early"; offerFrom: string; autoRenew: boolean; endsOn: string }
  /** Priced: both boxes, the reason, mileage for a car, and the choice */
  | {
      stage: "offered";
      autoRenew: boolean;
      thisYear: { pence: number; per: "mo" | "yr" };
      next: { pence: number; per: "mo" | "yr"; from: string };
      reason: string;
      paymentDay: string;
      annualMileage: number | null;
      endsOn: string;
    }
  /** The card couldn't be charged: Pay to renew until the end of endsOn */
  | { stage: "needs_payment"; endsOn: string }
  /** Bought: next year's policy */
  | { stage: "renewed"; startsOn: string; reference: string }
  | null;

/** The renewal stage from its rows: what exists wins over the date, so an asOf test shows too */
function renewalView(
  policy: { product: string; status: string; endsOn: string; autoRenew: boolean },
  changes: PolicyChanges,
  state: RenewalState,
  today: string,
): PolicyRenewal {
  if (state.renewedBy) {
    return {
      stage: "renewed",
      startsOn: state.renewedBy.startsOn,
      reference: state.renewedBy.reference,
    };
  }
  if (policy.product !== "car" && policy.product !== "home") return null;
  if (policy.status !== "active" || changes.cancellation || changes.owed) return null;
  const { offerFrom, paymentDay, startsOn } = renewalDays(policy.endsOn);
  if (state.item?.quoteStatus === "renewal_offered") {
    if (state.asked) return { stage: "needs_payment", endsOn: policy.endsOn };
    if (state.offer) {
      return {
        stage: "offered",
        autoRenew: policy.autoRenew,
        thisYear: { pence: state.offer.previousPence, per: state.offer.per },
        next: { pence: state.offer.pricePence, per: state.offer.per, from: startsOn },
        reason: state.offer.reason,
        paymentDay,
        annualMileage: policy.product === "car" ? state.mileage : null,
        endsOn: policy.endsOn,
      };
    }
  }
  if (!state.item && today < offerFrom) {
    return { stage: "early", offerFrom, autoRenew: policy.autoRenew, endsOn: policy.endsOn };
  }
  return null;
}

/** Whether the policy can be changed online, and its latest change that went past pricing */
export interface PolicyChanges {
  /**
   * A car or home policy in force, with no failed instalment and no scheduled cancellation
   * (decision 6; home from 6.3c; 6.3d)
   */
  eligible: boolean;
  latest: { id: string; status: string; failureReason: string | null } | null;
  /** A cancellation confirmed for a later day (6.3d, decision 5): it can still be kept */
  cancellation: { changeId: string; endsOn: string } | null;
  /** A car or home policy in force with an instalment owed: only Cancel policy, which says so */
  owed: boolean;
  /** Inside the 14 days, or not started: a cancellation ends today with everything back (6.3d) */
  coolingOff: boolean;
  /** A monthly policy's days a cancellation can end on (6.3d, decision 2); null when annual */
  endDays: string[] | null;
  /** The latest change sent for review and what became of it (6.11b, decisions 4, 5, 10, 12) */
  review: ChangeForReview | null;
}

export interface ChangeForReview {
  id: string;
  /** "stale": withdrawn because the policy changed under it; "expired": approved, not confirmed in time */
  status: "referred" | "approved" | "declined" | "stale" | "expired";
  /** "Replace car with Mercedes-AMG A 45 S" */
  summary: string;
  sentOn: string;
  /** Approved: the last day to confirm it */
  confirmBy: string | null;
  /** Declined: the customer's reason line, never a figure */
  reasonLine: string | null;
}

/** The policy's latest change sent for review, unless it was confirmed, withdrawn or expired */
async function changeForReview(
  db: Db | Tx,
  policy: { id: string; endsOn: string; status: string },
  today: string,
): Promise<ChangeForReview | null> {
  // A lapsed, cancelled or ended policy has no change waiting (decision 5)
  if (policy.status !== "active" || today >= policy.endsOn) return null;
  const [row] = await db
    .select({
      id: policyChanges.id,
      status: policyChanges.status,
      failureReason: policyChanges.failureReason,
      request: policyChanges.request,
      reasonCode: policyChanges.reasonCode,
      createdAt: policyChanges.createdAt,
    })
    .from(policyChanges)
    .where(
      and(
        eq(policyChanges.policyId, policy.id),
        sql`exists (select 1 from underwriting_decisions d where d.policy_change_id = ${policyChanges.id})`,
      ),
    )
    .orderBy(desc(policyChanges.createdAt), desc(policyChanges.id))
    .limit(1);
  if (!row) return null;
  const stale = row.status === "withdrawn" && row.failureReason === "stale";
  let expired = row.status === "abandoned" && row.failureReason === "expired";
  if (!["referred", "approved", "declined"].includes(row.status) && !stale && !expired) return null;
  let confirmByDay: string | null = null;
  if (row.status === "approved") {
    const decision = await approvalDecisionOf(db, row.id);
    confirmByDay = decision ? confirmBy(decision.createdAt, policy.endsOn) : null;
    // Past its day: shown as expired (the next price or send marks the row so)
    if (!confirmByDay || confirmByDay < today) expired = true;
  }
  const request = row.request as PolicyChangeRequest;
  let car: string | undefined;
  if (request.kind === "car_replaced") {
    const [model] = await db
      .select({ make: vehicleCatalogue.make, model: vehicleCatalogue.model })
      .from(vehicleCatalogue)
      .where(eq(vehicleCatalogue.id, request.catalogueVariantId));
    car = model ? `${model.make} ${model.model}` : undefined;
  }
  let removedDriver: string | undefined;
  if (request.kind === "driver_removed") {
    const [driver] = await db
      .select({ firstName: drivers.firstName, lastName: drivers.lastName })
      .from(drivers)
      .where(eq(drivers.id, request.driverId));
    removedDriver = driver ? `${driver.firstName} ${driver.lastName}` : undefined;
  }
  return {
    id: row.id,
    status: stale ? "stale" : expired ? "expired" : (row.status as ChangeForReview["status"]),
    summary: changeSummary(request, { car, removedDriver }),
    sentOn: todayIso(row.createdAt),
    confirmBy: expired ? null : confirmByDay,
    reasonLine:
      row.status === "declined" && row.reasonCode
        ? REASON_COPY[row.reasonCode as ReasonCode].customer
        : null,
  };
}

const summaryColumns = {
  id: true,
  reference: true,
  product: true,
  coverLevel: true,
  status: true,
  startsOn: true,
  endsOn: true,
} as const;

export const listMyPolicies = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<PolicyListItem[]> => {
    if (!actor.customerId) return [];
    const rows = await db.query.policies.findMany({
      columns: {
        ...summaryColumns,
        quoteId: true,
        quoteItemId: true,
        bundleId: true,
        annualPremiumPence: true,
        createdAt: true,
        renewalOfPolicyId: true,
      },
      where: eq(policies.customerId, actor.customerId),
      orderBy: desc(policies.createdAt),
    });
    // Renewed policies (6.3e, decision 10): next year's start for the old one's row, and an ended
    // old one drops off, so the same car or home isn't listed twice
    const today = todayIso(new Date());
    const renewedStart = new Map(
      rows.flatMap((r) =>
        r.renewalOfPolicyId ? [[r.renewalOfPolicyId, r.startsOn] as const] : [],
      ),
    );
    const listed = rows.filter((r) => !(renewedStart.has(r.id) && r.endsOn < today));
    // Monthly means a Stripe subscription, which the portal can change the card on: 5.6's demo
    // monthly rows have none (ruling R12, as /account/billing decides)
    const subscribed = await db
      .selectDistinct({ quoteId: payments.quoteId })
      .from(payments)
      .where(
        and(eq(payments.customerId, actor.customerId), isNotNull(payments.stripeSubscriptionId)),
      );
    const monthlyQuotes = new Set(subscribed.map((row) => row.quoteId));
    // A bundle's saving is its quote's discount on the combined premiums. A one-item quote with
    // bundle_policy_id has the same column, earned by that earlier policy (6.1b, decision 6)
    const quoteIds = [...new Set(listed.map((r) => r.quoteId))];
    const savings = new Map(
      quoteIds.length
        ? (
            await db
              .select({
                id: quotes.id,
                savingPence: quotes.bundleDiscountPence,
                earnedBy: quotes.bundlePolicyId,
                subtotalPence: quotes.subtotalPence,
                iptPence: quotes.iptPence,
              })
              .from(quotes)
              .where(and(eq(quotes.customerId, actor.customerId), inArray(quotes.id, quoteIds)))
          ).map((q) => {
            // The quote's IPT rate: its IPT over what it was charged on (as getMyPolicy)
            const taxed = (q.subtotalPence ?? 0) - (q.savingPence ?? 0);
            const iptRate = taxed > 0 ? (q.iptPence ?? 0) / taxed : 0;
            return [q.id, { savingPence: q.savingPence ?? 0, earnedBy: q.earnedBy, iptRate }];
          })
        : [],
    );
    const labels = await labelsFor(
      db,
      listed.map((r) => r.quoteItemId),
    );
    // Each bundled policy's own share of the saving, from its latest version (6.3d)
    const bundledIds = listed.filter((r) => r.bundleId).map((r) => r.id);
    const ownSavings = new Map(
      bundledIds.length
        ? (
            await db
              .selectDistinctOn([policyVersions.policyId], {
                policyId: policyVersions.policyId,
                pence: sql<number>`coalesce((${policyVersions.snapshot} -> 'money' ->> 'savingPence')::int, 0)`,
              })
              .from(policyVersions)
              .where(inArray(policyVersions.policyId, bundledIds))
              .orderBy(policyVersions.policyId, desc(policyVersions.version))
          ).map((v) => [v.policyId, v.pence])
        : [],
    );
    return listed.map(
      ({ quoteId, quoteItemId, bundleId, createdAt, renewalOfPolicyId, ...policy }) => {
        const saving = savings.get(quoteId);
        const next = renewedStart.get(policy.id);
        return {
          ...policy,
          boughtOn: todayIso(createdAt),
          renewedStartsOn: next && next > today ? next : null,
          renewalOfPolicyId,
          annualTotalPence: Math.round(policy.annualPremiumPence * (1 + (saving?.iptRate ?? 0))),
          monthly: monthlyQuotes.has(quoteId),
          bundle: bundleId
            ? {
                id: bundleId,
                savingPence: saving?.savingPence ?? 0,
                ownSavingPence: ownSavings.get(policy.id) ?? 0,
              }
            : null,
          earnedBy:
            !bundleId && saving?.earnedBy
              ? { policyId: saving.earnedBy, savingPence: saving.savingPence }
              : null,
          label: labels.get(quoteItemId) ?? null,
        };
      },
    );
  },
);

/** The Overview's "Next payment" card (6.1, decision 4) */
export type NextPayment =
  | { kind: "overdue"; outstandingPence: number }
  | { kind: "due"; amountPence: number; dueOn: string }
  | { kind: "none" };

/**
 * Unpaid and still owed: not taken yet, or taken and refused but not a month Kerb voided while the
 * cover had lapsed (isOwed, 5.6b decision 8). Only while the quote still has a policy in force or
 * lapsed: cancelling leaves the later instalments `scheduled`, and they're never taken.
 */
function owedBy(db: Db, customerId: string) {
  return and(
    eq(payments.customerId, customerId),
    or(
      eq(payments.status, "scheduled"),
      and(eq(payments.status, "failed"), isNull(payments.voidedAt)),
    ),
    exists(
      db
        .select({ id: policies.id })
        .from(policies)
        .where(
          and(
            eq(policies.quoteId, payments.quoteId),
            inArray(policies.status, ["active", "lapsed"]),
          ),
        ),
    ),
  );
}

/** The calendar day before an ISO date */
function dayBefore(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Overdue once the due date has passed. A `scheduled` payment gets the day after it was due before
 * that: Stripe may already have taken it, and the webhook can be a day late. A `failed` row is
 * already the webhook's answer, so it is overdue as soon as the due date has passed.
 */
function paymentOverdue(status: string, dueOn: string, today: string): boolean {
  if (dueOn >= today) return false;
  if (status === "failed") return true;
  return dueOn < dayBefore(today);
}

/**
 * Overdue payments first (their total), else the earliest unpaid payment that isn't overdue yet,
 * else none. `now` is for the tests.
 */
export const getMyNextPayment = defineRead(
  "signed_in",
  z.object({ now: z.date().optional() }),
  async (actor, { now }, db): Promise<NextPayment> => {
    if (!actor.customerId) return { kind: "none" };
    const today = todayIso(now ?? new Date());
    const rows = await db
      .select({
        amountPence: payments.amountPence,
        dueOn: payments.dueOn,
        status: payments.status,
      })
      .from(payments)
      .where(owedBy(db, actor.customerId))
      .orderBy(asc(payments.dueOn), asc(payments.id));
    const overdue = rows.filter((row) => paymentOverdue(row.status, row.dueOn, today));
    if (overdue.length > 0) {
      return {
        kind: "overdue",
        outstandingPence: overdue.reduce((total, row) => total + row.amountPence, 0),
      };
    }
    const next = rows[0];
    return next
      ? { kind: "due", amountPence: next.amountPence, dueOn: next.dueOn }
      : { kind: "none" };
  },
);

/** A policy reference as customers see it (policies_reference_check) */
export const policyReference = z.string().regex(/^KRB-\d{6}$/);

/** By the reference in its URL (6.2, decision 1); another customer's is as missing as an unknown one */
export const getMyPolicy = defineRead(
  "signed_in",
  z.object({ reference: policyReference }),
  async (actor, { reference }, db): Promise<PolicyDetail> => {
    if (!actor.customerId) throw new AuthzError("NOT_FOUND");
    const row = await db.query.policies.findFirst({
      columns: {
        ...summaryColumns,
        annualPremiumPence: true,
        compulsoryExcessPence: true,
        voluntaryExcessPence: true,
        autoRenew: true,
        bundleId: true,
        quoteId: true,
        createdAt: true,
        cancelledAt: true,
      },
      where: and(eq(policies.reference, reference), eq(policies.customerId, actor.customerId)),
      with: {
        customer: {
          columns: {
            firstName: true,
            lastName: true,
            addressLine1: true,
            addressLine2: true,
            town: true,
            postcode: true,
          },
        },
        quote: {
          columns: {
            reference: true,
            paymentPlan: true,
            subtotalPence: true,
            bundleDiscountPence: true,
            iptPence: true,
          },
        },
        quoteItem: {
          columns: {},
          with: {
            vehicle: {
              columns: {
                catalogueVariantId: true,
                make: true,
                model: true,
                variant: true,
                year: true,
                registration: true,
                valuePence: true,
                usage: true,
              },
            },
            drivers: {
              columns: {
                id: true,
                firstName: true,
                lastName: true,
                isMain: true,
                licenceYears: true,
                relationship: true,
              },
              orderBy: (driver, { desc, asc }) => [desc(driver.isMain), asc(driver.createdAt)],
            },
            property: {
              columns: {
                addressLine1: true,
                addressLine2: true,
                town: true,
                postcode: true,
                propertyType: true,
                yearBuilt: true,
                bedrooms: true,
                rebuildCostPence: true,
                contentsValuePence: true,
                valuablesPence: true,
                lockType: true,
                windowLocks: true,
                alarmType: true,
                hasSmokeAlarm: true,
              },
            },
          },
        },
        claims: {
          columns: claimSummaryColumns,
          orderBy: (claim, { desc }) => [desc(claim.createdAt)],
        },
      },
    });
    if (!row) throw new AuthzError("NOT_FOUND");
    const {
      bundleId,
      quoteId: _quoteId,
      createdAt,
      cancelledAt,
      customer,
      quote,
      quoteItem,
      ...policy
    } = row;
    // The money is the latest version's (6.3b, decision 2): the quote's prices stay as sold, so a
    // changed policy's tier, add-on prices, saving, total and instalment live in its version
    const { money } = (await latestVersion(db, policy.id)).snapshot;
    const today = todayIso(new Date());
    const changes = await changesOf(db, row, quote.paymentPlan, today);
    const state = await renewalState(db, row.id);
    const plan = await planOf(db, row, money.instalmentPence);
    // The quote's IPT rate: its IPT over what it was charged on (premiums less any saving)
    const taxed = (quote.subtotalPence ?? 0) - (quote.bundleDiscountPence ?? 0);
    const iptRate = taxed > 0 ? (quote.iptPence ?? 0) / taxed : 0;
    return {
      ...policy,
      annualTotalPence: Math.round(policy.annualPremiumPence * (1 + iptRate)),
      boughtOn: todayIso(createdAt),
      // The last day of cover: cancelled_at is the midnight after it, or (cooling-off, a lapse)
      // the moment the cover stopped (6.3d, decision 13)
      cancelledOn: cancelledAt ? todayIso(new Date(cancelledAt.getTime() - 1)) : null,
      policyholder: customer,
      car: quoteItem.vehicle ?? null,
      drivers: quoteItem.drivers,
      home: quoteItem.property ?? null,
      coverPremiumPence: money.tierPence,
      addons: money.addons,
      saving:
        money.savingPence > 0
          ? { kind: bundleId ? "bundle" : "earned", pence: money.savingPence }
          : null,
      bundled: bundleId !== null,
      plan,
      quote: { reference: quote.reference, totalPence: money.quoteTotalPence },
      claim: {
        eligible: claimablePolicy(policy, today),
        draftReference: policy.claims.find((c) => c.status === "draft")?.reference ?? null,
      },
      changes,
      renewal: renewalView(row, changes, state, today),
      renewalOf: state.renewalOf,
      review: await reviewSummaryOf(db, row.id),
    };
  },
);

/**
 * How the policy is paid. Monthly, while it's live, the instalment is the next one still to be
 * taken: a bundle's instalments drop when its other policy is cancelled (6.3d, decision 6), which
 * doesn't write a version of this one. Otherwise, the latest version's.
 */
async function planOf(
  db: Db,
  policy: { id: string; status: string; quoteId: string; bundleId: string | null },
  versionInstalment: number | null,
): Promise<PolicyDetail["plan"]> {
  if (versionInstalment === null) return { kind: "annual" };
  const live = policy.status === "active" || policy.status === "lapsed";
  const [next] = live
    ? await db
        .select({ amountPence: payments.amountPence })
        .from(payments)
        .where(and(eq(payments.quoteId, policy.quoteId), eq(payments.status, "scheduled")))
        .orderBy(asc(payments.dueOn))
        .limit(1)
    : [];
  // Only a live policy is paid with the other one: a cancelled one keeps its last figure, alone
  const [other] =
    live && policy.bundleId
      ? await db
          .select({ id: policies.id })
          .from(policies)
          .where(
            and(
              eq(policies.quoteId, policy.quoteId),
              ne(policies.id, policy.id),
              inArray(policies.status, ["active", "lapsed"]),
            ),
          )
          .limit(1)
      : [];
  return {
    kind: "monthly",
    instalmentPence: next?.amountPence ?? versionInstalment,
    shared: other !== undefined,
  };
}

/** "Make a change"'s inputs (6.3b, decision 6): the server checks them all again on each change */
async function changesOf(
  db: Db,
  policy: {
    id: string;
    product: string;
    status: string;
    startsOn: string;
    endsOn: string;
    quoteId: string;
    createdAt: Date;
  },
  paymentPlan: string | null,
  today: string,
): Promise<PolicyChanges> {
  const monthly = paymentPlan === "monthly";
  const instalments = monthly
    ? await db
        .select({ dueOn: payments.dueOn, status: payments.status, voidedAt: payments.voidedAt })
        .from(payments)
        .where(eq(payments.quoteId, policy.quoteId))
        .orderBy(asc(payments.dueOn))
    : [];
  // A month voided after a lapse is never owed (isOwed, 5.6b)
  const owes = instalments.some((p) => p.status === "failed" && !p.voidedAt);
  const [scheduled] = await db
    .select({ id: policyChanges.id, request: policyChanges.request })
    .from(policyChanges)
    .where(and(eq(policyChanges.policyId, policy.id), eq(policyChanges.status, "scheduled")))
    .limit(1);
  const [latest] = await db
    .select({
      id: policyChanges.id,
      status: policyChanges.status,
      failureReason: policyChanges.failureReason,
    })
    .from(policyChanges)
    .where(
      and(
        eq(policyChanges.policyId, policy.id),
        inArray(policyChanges.status, ["awaiting_payment", "applied", "failed"]),
      ),
    )
    .orderBy(desc(policyChanges.updatedAt))
    .limit(1);
  const inForce =
    (policy.product === "car" || policy.product === "home") &&
    policy.status === "active" &&
    today < policy.endsOn;
  return {
    eligible: inForce && !owes && !scheduled,
    latest: latest ?? null,
    cancellation: scheduled
      ? { changeId: scheduled.id, endsOn: (scheduled.request as { endsOn: string }).endsOn }
      : null,
    owed: inForce && owes && !scheduled,
    coolingOff: today <= coolingOffLastDay(todayIso(policy.createdAt)) || today < policy.startsOn,
    endDays: monthly ? monthlyEndDays(instalments, today, policy.endsOn) : null,
    review: await changeForReview(db, policy, today),
  };
}
