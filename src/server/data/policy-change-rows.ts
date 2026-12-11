import type { Acquisition } from "#/features/quote/acquisition";
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, sql } from "drizzle-orm";

import type { CancellationChange } from "#/features/policy-changes/request";

import type { NewDriver } from "#/features/policy-changes/request";
import { todayIso, wholeYearsBetween } from "#/features/quote/schemas/dates";
import type { Db } from "#/server/db/client";
import {
  claims,
  customers,
  drivers,
  payments,
  policies,
  policyChanges,
  policyVersions,
  properties,
  quoteItemAddons,
  quoteItemOptions,
  quoteItems,
  quotes,
  underwritingDecisions,
  users,
  vehicleCatalogue,
  vehicles,
} from "#/server/db/schema";
import type { CoverLevel, ReasonCode } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import type { HomeRatingRows, PolicyRatingRows } from "#/server/policy-changes/inputs";
import type { ResolvedChange } from "#/server/policy-changes/resolve";

import { liveApprovals, type PolicyApproval } from "./policy-approval-rows";
import { itemDetailRows } from "./referral-rows";

// The rows behind a policy change (6.3b): the policy locked with everything it's rated from, the
// customer's other policies that change what's allowed, the policy_changes row, and the in-place
// updates a change makes (decision 2). The protected writes in src/server/policy-changes/ call
// these; nothing here checks who is asking.

/** What every stored policy carries, whatever it insures */
interface StoredBase {
  policy: {
    id: string;
    reference: string;
    customerId: string;
    quoteId: string;
    quoteItemId: string;
    bundleId: string | null;
    product: string;
    status: string;
    startsOn: string;
    endsOn: string;
    coverLevel: CoverLevel;
    compulsoryExcessPence: number;
    voluntaryExcessPence: number;
    annualPremiumPence: number;
    version: number;
  };
  ratingVersionId: string;
  /** acquisition: where the visit that bought it came from (6.14), which a renewal copies */
  quote: { paymentPlan: string | null; bundleDiscountPence: number; acquisition: Acquisition };
  customer: { firstName: string; email: string; addressLine1: string };
  /** Named drivers as the dialogs and audit see them */
  driverRelationships: Map<string, string | null>;
  /** Every driver's name, for the email */
  driverNames: Map<string, string>;
  /** Instalments owed: failed and not voided, since a month voided after a lapse is never owed */
  failedInstalments: number;
  scheduledInstalments: number;
  /** The London day the policy was bought: cooling-off counts from it (6.3d, decision 3) */
  purchasedOn: string;
  /** Any claim on the policy other than a draft: no refund on cancelling (6.3d, decision 4) */
  hasClaim: boolean;
  /** The quote's instalment rows (one for an annual plan), by due day */
  instalments: { dueOn: string; status: string }[];
  /** A confirmed cancellation waiting for its day (6.3d, decision 5) */
  scheduledCancellation: { changeId: string; endsOn: string } | null;
  /** A change waiting for its top-up (6.3b, decision 7) */
  awaitingPayment: boolean;
  /** The newest live approval's loading (6.11b, decision 14) */
  loadingPercent: number | null;
  /** What underwriters accepted on the policy, live ones only */
  approvals: PolicyApproval[];
}

export type StoredCarPolicy = StoredBase & { product: "car" } & PolicyRatingRows;
/** A home policy (6.3c): no drivers, so its driver maps are empty */
export type StoredHomePolicy = StoredBase & { product: "home" } & HomeRatingRows;
export type StoredPolicy = StoredCarPolicy | StoredHomePolicy;

/** The car policy a car-only change was checked against; a home here is a bug */
export function carPolicy(stored: StoredPolicy): StoredCarPolicy {
  if (stored.product !== "car") throw new Error(`policy-changes: ${stored.policy.id} isn't a car`);
  return stored;
}

/** The home policy a home-only change was checked against; a car here is a bug */
export function homePolicy(stored: StoredPolicy): StoredHomePolicy {
  if (stored.product !== "home")
    throw new Error(`policy-changes: ${stored.policy.id} isn't a home`);
  return stored;
}

/** The customer's policy id by reference; null when it isn't theirs */
export async function myPolicyId(
  tx: Tx,
  reference: string,
  customerId: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: policies.id })
    .from(policies)
    .where(and(eq(policies.reference, reference), eq(policies.customerId, customerId)));
  return row?.id ?? null;
}

/**
 * The policy, locked until the transaction ends, with everything a change is rated from. Null for
 * a policy that isn't a car (the caller refuses it): only car policies change online.
 */
export async function loadPolicyForChange(
  tx: Tx,
  policyId: string,
  { lock = true }: { lock?: boolean } = {},
): Promise<StoredPolicy | null> {
  // A staff read of a referred change (6.11b) prices the policy without locking it
  const query = tx.select().from(policies).where(eq(policies.id, policyId));
  const [policy] = lock ? await query.for("update") : await query;
  if (!policy || (policy.product !== "car" && policy.product !== "home")) return null;

  const [item] = await tx
    .select({ ratingVersionId: quoteItems.ratingVersionId })
    .from(quoteItems)
    .where(eq(quoteItems.id, policy.quoteItemId));
  const [quote] = await tx
    .select({
      paymentPlan: quotes.paymentPlan,
      bundleDiscountPence: quotes.bundleDiscountPence,
      channel: quotes.acquisitionChannel,
      platform: quotes.acquisitionPlatform,
      campaign: quotes.acquisitionCampaign,
    })
    .from(quotes)
    .where(eq(quotes.id, policy.quoteId));
  const [customer] = await tx
    .select({
      firstName: customers.firstName,
      postcode: customers.postcode,
      addressLine1: customers.addressLine1,
      email: users.email,
    })
    .from(customers)
    .innerJoin(users, eq(users.id, customers.userId))
    .where(eq(customers.id, policy.customerId));
  const driverRows = await tx
    .select()
    .from(drivers)
    .where(eq(drivers.quoteItemId, policy.quoteItemId))
    .orderBy(sql`${drivers.isMain} desc`, asc(drivers.createdAt), asc(drivers.id));
  const addons = await tx
    .select({ addon: quoteItemAddons.addon })
    .from(quoteItemAddons)
    .where(
      and(eq(quoteItemAddons.quoteItemId, policy.quoteItemId), eq(quoteItemAddons.selected, true)),
    )
    .orderBy(asc(quoteItemAddons.addon));
  const instalments = await tx
    .select({ status: payments.status, voidedAt: payments.voidedAt, dueOn: payments.dueOn })
    .from(payments)
    .where(eq(payments.quoteId, policy.quoteId))
    .orderBy(asc(payments.dueOn));
  const [claim] = await tx
    .select({ id: claims.id })
    .from(claims)
    .where(and(eq(claims.policyId, policy.id), ne(claims.status, "draft")))
    .limit(1);
  const waiting = await tx
    .select({ id: policyChanges.id, status: policyChanges.status, request: policyChanges.request })
    .from(policyChanges)
    .where(
      and(
        eq(policyChanges.policyId, policy.id),
        inArray(policyChanges.status, ["scheduled", "awaiting_payment"]),
      ),
    );
  const scheduled = waiting.find((c) => c.status === "scheduled");

  const base = {
    policy: {
      id: policy.id,
      reference: policy.reference,
      customerId: policy.customerId,
      quoteId: policy.quoteId,
      quoteItemId: policy.quoteItemId,
      bundleId: policy.bundleId,
      product: policy.product,
      status: policy.status,
      startsOn: policy.startsOn,
      endsOn: policy.endsOn,
      coverLevel: policy.coverLevel as CoverLevel,
      compulsoryExcessPence: policy.compulsoryExcessPence,
      voluntaryExcessPence: policy.voluntaryExcessPence,
      annualPremiumPence: policy.annualPremiumPence,
      version: policy.version,
    },
    ratingVersionId: item!.ratingVersionId,
    quote: {
      paymentPlan: quote!.paymentPlan,
      bundleDiscountPence: quote!.bundleDiscountPence ?? 0,
      // The table's checks hold these to the closed sets
      acquisition: {
        channel: quote!.channel,
        platform: quote!.platform,
        campaign: quote!.campaign,
      } as Acquisition,
    },
    customer: {
      firstName: customer!.firstName,
      email: customer!.email,
      addressLine1: customer!.addressLine1,
    },
    driverRelationships: new Map(
      driverRows.filter((d) => !d.isMain).map((d) => [d.id, d.relationship]),
    ),
    driverNames: new Map(driverRows.map((d) => [d.id, `${d.firstName} ${d.lastName}`])),
    failedInstalments: instalments.filter((p) => p.status === "failed" && !p.voidedAt).length,
    scheduledInstalments: instalments.filter((p) => p.status === "scheduled").length,
    purchasedOn: todayIso(policy.createdAt),
    hasClaim: claim !== undefined,
    instalments: instalments.map((p) => ({ dueOn: p.dueOn, status: p.status })),
    scheduledCancellation: scheduled
      ? { changeId: scheduled.id, endsOn: (scheduled.request as CancellationChange).endsOn }
      : null,
    awaitingPayment: waiting.some((c) => c.status === "awaiting_payment"),
    loadingPercent: policy.loadingPercent,
    approvals: await liveApprovals(tx, policy.id),
  };
  const common = {
    coverLevel: policy.coverLevel as CoverLevel,
    addons: addons.map((a) => a.addon),
    voluntaryExcessPence: policy.voluntaryExcessPence,
  };

  // A car is kept at the customer's address (6.3b); a home is rated at its own (6.11 shares this)
  const rows = await itemDetailRows(tx, policy.quoteItemId, policy.product, {
    ...common,
    postcode: customer!.postcode,
  });
  if (!rows || rows.product === "business") return null;
  return { ...base, ...rows };
}

/** A catalogue car as Change car prices and stores it (6.3c, decision 3) */
export interface CatalogueCar {
  id: string;
  make: string;
  model: string;
  year: number;
  variant: string;
  fuelType: string;
  doors: number;
  insuranceGroup: number;
  valuePence: number;
}

/** An active catalogue row, by id or by the four fields a demo plate names; null when there's none */
export async function catalogueCar(
  tx: Tx,
  by: { id: string } | { make: string; model: string; year: number; variant: string },
): Promise<CatalogueCar | null> {
  const where =
    "id" in by
      ? eq(vehicleCatalogue.id, by.id)
      : and(
          eq(vehicleCatalogue.make, by.make),
          eq(vehicleCatalogue.model, by.model),
          eq(vehicleCatalogue.year, by.year),
          eq(vehicleCatalogue.variant, by.variant),
        );
  const [row] = await tx
    .select({
      id: vehicleCatalogue.id,
      make: vehicleCatalogue.make,
      model: vehicleCatalogue.model,
      year: vehicleCatalogue.year,
      variant: vehicleCatalogue.variant,
      fuelType: vehicleCatalogue.fuelType,
      doors: vehicleCatalogue.doors,
      insuranceGroup: vehicleCatalogue.insuranceGroup,
      valuePence: vehicleCatalogue.valuePence,
    })
    .from(vehicleCatalogue)
    .where(and(where, eq(vehicleCatalogue.isActive, true)));
  return row ?? null;
}

/** Whether the customer has another car policy in force on `today` (decision 11) */
export async function hasOtherActiveCarPolicy(
  tx: Tx,
  customerId: string,
  policyId: string,
  today: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: policies.id })
    .from(policies)
    .where(
      and(
        eq(policies.customerId, customerId),
        eq(policies.product, "car"),
        eq(policies.status, "active"),
        ne(policies.id, policyId),
        gte(policies.endsOn, today),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Whether another policy bought on the same quote is still active or lapsed: a monthly bundle's
 * subscription carries on for it (6.3d, decision 6)
 */
export async function hasOtherLivePolicyOnQuote(
  tx: Tx,
  quoteId: string,
  policyId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: policies.id })
    .from(policies)
    .where(
      and(
        eq(policies.quoteId, quoteId),
        ne(policies.id, policyId),
        inArray(policies.status, ["active", "lapsed"]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The first line of the address an active home policy of the customer's insures, if any */
export async function activeHomeAddressLine(
  tx: Tx,
  customerId: string,
  today: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ line: properties.addressLine1 })
    .from(policies)
    .innerJoin(properties, eq(properties.quoteItemId, policies.quoteItemId))
    .where(
      and(
        eq(policies.customerId, customerId),
        eq(policies.product, "home"),
        eq(policies.status, "active"),
        gte(policies.endsOn, today),
      ),
    )
    .limit(1);
  return row?.line ?? null;
}

export type PolicyChangeRow = typeof policyChanges.$inferSelect;
export type NewPolicyChange = typeof policyChanges.$inferInsert;

export async function insertPolicyChange(tx: Tx, values: NewPolicyChange): Promise<string> {
  const [row] = await tx.insert(policyChanges).values(values).returning({ id: policyChanges.id });
  return row!.id;
}

/**
 * The scheduled cancellations whose last day of cover is before `today` (6.3d, decision 5), oldest
 * first: the daily job applies each
 */
export async function dueCancellations(db: Db | Tx, today: string): Promise<{ id: string }[]> {
  return db
    .select({ id: policyChanges.id })
    .from(policyChanges)
    .where(
      and(
        eq(policyChanges.kind, "cancellation"),
        eq(policyChanges.status, "scheduled"),
        sql`${policyChanges.request} ->> 'endsOn' < ${today}`,
      ),
    )
    .orderBy(asc(policyChanges.createdAt), asc(policyChanges.id));
}

/** A change, locked, whoever's it is (the daily job's) */
export async function lockPolicyChange(tx: Tx, changeId: string): Promise<PolicyChangeRow | null> {
  const [row] = await tx
    .select()
    .from(policyChanges)
    .where(eq(policyChanges.id, changeId))
    .for("update");
  return row ?? null;
}

/** The customer's change, locked; null when it isn't theirs */
export async function lockMyPolicyChange(
  tx: Tx,
  changeId: string,
  customerId: string,
): Promise<PolicyChangeRow | null> {
  const [row] = await tx
    .select()
    .from(policyChanges)
    .where(and(eq(policyChanges.id, changeId), eq(policyChanges.customerId, customerId)))
    .for("update");
  return row ?? null;
}

export async function updatePolicyChange(
  tx: Db | Tx,
  changeId: string,
  patch: Partial<NewPolicyChange>,
): Promise<void> {
  await tx.update(policyChanges).set(patch).where(eq(policyChanges.id, changeId));
}

/** A cancellation applied (6.3d): the policy cancelled at `cancelledAt`, its version moved on */
export async function setPolicyCancelled(
  tx: Tx,
  policyId: string,
  cancelledAt: Date,
  version: number,
): Promise<void> {
  await tx
    .update(policies)
    .set({ status: "cancelled", cancelledAt, version })
    .where(eq(policies.id, policyId));
}

/** What a change leaves the policy's own columns as */
export interface PolicyAfter {
  coverLevel: CoverLevel;
  compulsoryExcessPence: number;
  voluntaryExcessPence: number;
  annualPremiumPence: number;
}

/**
 * Makes the change to the bought quote item's rows and the customer (decision 2), and the policy's
 * own columns, with its version moved on. A bundle's shared quote postcode is left alone
 * (decision 11): car rating reads the customer's.
 */
export async function applyChangeRows(
  tx: Tx,
  stored: StoredPolicy,
  change: ResolvedChange,
  after: PolicyAfter,
  version: number,
  today: string,
): Promise<void> {
  const { policy } = stored;
  switch (change.kind) {
    case "address":
      await tx
        .update(customers)
        .set({
          addressLine1: change.addressLine1,
          addressLine2: change.addressLine2,
          town: change.town,
          postcode: change.postcode,
        })
        .where(eq(customers.id, policy.customerId));
      if (!policy.bundleId) {
        await tx
          .update(quotes)
          .set({ postcode: change.postcode })
          .where(eq(quotes.id, policy.quoteId));
      }
      await tx
        .update(vehicles)
        .set({ overnightLocation: change.overnightLocation })
        .where(eq(vehicles.quoteItemId, policy.quoteItemId));
      break;
    case "driver_added":
      await tx.insert(drivers).values(newDriverRow(policy.quoteItemId, change.driver, today));
      break;
    case "driver_removed":
      await tx
        .delete(drivers)
        .where(
          and(
            eq(drivers.id, change.driverId),
            eq(drivers.quoteItemId, policy.quoteItemId),
            eq(drivers.isMain, false),
          ),
        );
      break;
    case "cover": {
      const [option] = await tx
        .select({ id: quoteItemOptions.id })
        .from(quoteItemOptions)
        .where(
          and(
            eq(quoteItemOptions.quoteItemId, policy.quoteItemId),
            eq(quoteItemOptions.coverLevel, change.coverLevel),
          ),
        );
      await tx
        .update(quoteItems)
        .set({
          ...(option ? { selectedOptionId: option.id } : {}),
          voluntaryExcessPence: change.voluntaryExcessPence,
        })
        .where(eq(quoteItems.id, policy.quoteItemId));
      await tx
        .update(quoteItemAddons)
        .set({ selected: false })
        .where(eq(quoteItemAddons.quoteItemId, policy.quoteItemId));
      if (change.addons.length) {
        await tx
          .update(quoteItemAddons)
          .set({ selected: true })
          .where(
            and(
              eq(quoteItemAddons.quoteItemId, policy.quoteItemId),
              inArray(quoteItemAddons.addon, change.addons),
            ),
          );
      }
      break;
    }
    case "car_replaced": {
      // The new car from its catalogue row; how it's used, parked and driven a year carry over
      const { car } = change;
      await tx
        .update(vehicles)
        .set({
          make: car.make,
          model: car.model,
          year: car.year,
          variant: car.variant,
          fuelType: car.fuelType,
          doors: car.doors,
          insuranceGroup: car.insuranceGroup,
          valuePence: car.valuePence,
          catalogueVariantId: car.id,
          registration: change.registration,
          currentMileage: change.currentMileage,
        })
        .where(eq(vehicles.quoteItemId, policy.quoteItemId));
      break;
    }
    case "home_contents":
      await tx
        .update(properties)
        .set({
          contentsValuePence: change.contentsValuePence,
          valuablesPence: change.valuablesPence,
        })
        .where(eq(properties.quoteItemId, policy.quoteItemId));
      break;
    case "home_security":
      await tx
        .update(properties)
        .set({
          lockType: change.lockType,
          windowLocks: change.windowLocks,
          alarmType: change.alarmType,
          hasAlarm: change.alarmType !== "none",
          hasSmokeAlarm: change.hasSmokeAlarm,
        })
        .where(eq(properties.quoteItemId, policy.quoteItemId));
      break;
  }
  await tx
    .update(policies)
    .set({ ...after, version })
    .where(eq(policies.id, policy.id));
}

function newDriverRow(quoteItemId: string, driver: NewDriver, today: string) {
  return {
    quoteItemId,
    isMain: false,
    firstName: driver.firstName,
    lastName: driver.lastName,
    dateOfBirth: driver.dateOfBirth,
    occupation: driver.occupation,
    licenceYears: wholeYearsBetween(driver.licenceDate, today),
    // Named drivers have no no-claims years of their own, and only one with no claims is added
    noClaimsYears: 0,
    pastClaims: 0,
    licenceType: driver.licenceType,
    employmentStatus: driver.employmentStatus,
    relationship: driver.relationship,
  };
}

// ---- Settling in Stripe (decision 5) ---------------------------------------------------------

/** The customer's Stripe customer id, and what a new one is made with */
export async function stripeCustomerOf(
  tx: Tx,
  customerId: string,
): Promise<{ stripeCustomerId: string | null; name: string; email: string }> {
  const [row] = await tx
    .select({
      stripeCustomerId: customers.stripeCustomerId,
      firstName: customers.firstName,
      lastName: customers.lastName,
      email: users.email,
    })
    .from(customers)
    .innerJoin(users, eq(users.id, customers.userId))
    .where(eq(customers.id, customerId));
  return {
    stripeCustomerId: row!.stripeCustomerId,
    name: `${row!.firstName} ${row!.lastName}`.trim(),
    email: row!.email,
  };
}

/** An underwriting decision on a referred change (6.11b): the rater's, or a handler's */
export async function insertChangeDecision(
  tx: Tx,
  values: {
    policyChangeId: string;
    outcome: "referred" | "quoted" | "declined";
    reasonCode?: ReasonCode | null;
    loadingPercent?: number | null;
    decidedBy?: string | null;
    note?: string | null;
  },
): Promise<number> {
  const [row] = await tx
    .insert(underwritingDecisions)
    .values(values)
    .returning({ id: underwritingDecisions.id });
  return row!.id;
}

/** The handler's approval of a referred change: its loading and when it was made (6.11b) */
export async function approvalDecisionOf(
  tx: Db | Tx,
  changeId: string,
): Promise<{ loadingPercent: number; createdAt: Date } | null> {
  const [row] = await tx
    .select({
      loadingPercent: underwritingDecisions.loadingPercent,
      createdAt: underwritingDecisions.createdAt,
    })
    .from(underwritingDecisions)
    .where(
      and(
        eq(underwritingDecisions.policyChangeId, changeId),
        eq(underwritingDecisions.outcome, "quoted"),
        isNotNull(underwritingDecisions.decidedBy),
      ),
    )
    .orderBy(desc(underwritingDecisions.createdAt))
    .limit(1);
  return row ? { loadingPercent: row.loadingPercent ?? 0, createdAt: row.createdAt } : null;
}

/** The named driver a change just added: the newest of the item's named drivers (6.11b) */
export async function newestNamedDriverId(tx: Tx, quoteItemId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: drivers.id })
    .from(drivers)
    .where(and(eq(drivers.quoteItemId, quoteItemId), eq(drivers.isMain, false)))
    .orderBy(desc(drivers.createdAt), desc(drivers.id))
    .limit(1);
  return row?.id ?? null;
}

/** The policy's change waiting for review or approved, if any (one at most, 6.11b decision 3) */
export async function waitingChangeFor(
  tx: Db | Tx,
  policyId: string,
): Promise<PolicyChangeRow | null> {
  const [row] = await tx
    .select()
    .from(policyChanges)
    .where(
      and(
        eq(policyChanges.policyId, policyId),
        inArray(policyChanges.status, ["referred", "approved"]),
      ),
    );
  return row ?? null;
}

/**
 * Withdraws the policy's waiting change (6.11b, decision 5): the policy changed under it, or the
 * customer withdrew it. `exceptId` is the approved change being applied now. Returns its id.
 */
export async function withdrawWaiting(
  tx: Tx,
  policyId: string,
  reason: "stale" | "customer",
  exceptId?: string | null,
): Promise<string | null> {
  const waiting = await waitingChangeFor(tx, policyId);
  if (!waiting || waiting.id === exceptId) return null;
  await updatePolicyChange(tx, waiting.id, { status: "withdrawn", failureReason: reason });
  return waiting.id;
}

/** The policy's change waiting for its top-up, if any (one at most, decision 7) */
export async function openChangeFor(tx: Tx, policyId: string): Promise<PolicyChangeRow | null> {
  const [row] = await tx
    .select()
    .from(policyChanges)
    .where(and(eq(policyChanges.policyId, policyId), eq(policyChanges.status, "awaiting_payment")));
  return row ?? null;
}

/** The change a top-up session pays for, locked */
export async function lockChangeBySession(
  tx: Tx,
  sessionId: string,
): Promise<PolicyChangeRow | null> {
  const [row] = await tx
    .select()
    .from(policyChanges)
    .where(eq(policyChanges.stripeSessionId, sessionId))
    .for("update");
  return row ?? null;
}

/**
 * What's been paid for the policy (6.3d, decision 3): its share of the quote's payments taken, plus
 * its applied top-ups, less its applied refunds. A bundle's shared payments are split by the
 * premiums they were paid at, each policy's version 1 (decision 8): a later change is paid by its
 * own top-up or instalments, so splitting by today's price would count it twice.
 */
export async function paidForPolicyPence(tx: Tx, stored: StoredPolicy): Promise<number> {
  const [taken] = await tx
    .select({ pence: sql<number>`coalesce(sum(${payments.amountPence}), 0)::int` })
    .from(payments)
    .where(and(eq(payments.quoteId, stored.policy.quoteId), eq(payments.status, "succeeded")));
  let share = 1;
  if (stored.policy.bundleId) {
    const sold = await tx
      .select({
        policyId: policyVersions.policyId,
        premium: sql<number>`(${policyVersions.snapshot} ->> 'annualPremiumPence')::int`,
      })
      .from(policyVersions)
      .innerJoin(policies, eq(policies.id, policyVersions.policyId))
      .where(and(eq(policies.quoteId, stored.policy.quoteId), eq(policyVersions.version, 1)));
    const all = sold.reduce((sum, v) => sum + v.premium, 0);
    const own = sold.find((v) => v.policyId === stored.policy.id)?.premium ?? 0;
    share = all > 0 ? own / all : 1;
  }
  const [moved] = await tx
    .select({
      pence: sql<number>`coalesce(sum(case ${policyChanges.settlement} when 'charge' then ${policyChanges.amountPence} when 'refund' then -${policyChanges.amountPence} else 0 end), 0)::int`,
    })
    .from(policyChanges)
    .where(and(eq(policyChanges.policyId, stored.policy.id), eq(policyChanges.status, "applied")));
  return Math.max(0, Math.round(taken!.pence * share) + moved!.pence);
}

/**
 * The payment intents a refund can come from, in order: the purchase's, then each applied
 * top-up's, newest first. A cancellation (6.3d) takes them newest first, the purchase's last.
 */
export async function refundablePaymentIntents(
  tx: Tx,
  quoteId: string,
  policyId: string,
): Promise<string[]> {
  const [first] = await tx
    .select({ id: payments.stripePaymentIntentId })
    .from(payments)
    .where(and(eq(payments.quoteId, quoteId), eq(payments.instalmentNumber, 1)));
  const topUps = await tx
    .select({ id: policyChanges.stripePaymentIntentId })
    .from(policyChanges)
    .where(
      and(
        eq(policyChanges.policyId, policyId),
        eq(policyChanges.status, "applied"),
        eq(policyChanges.settlement, "charge"),
      ),
    )
    .orderBy(sql`${policyChanges.appliedAt} desc`);
  return [first?.id, ...topUps.map((t) => t.id)].filter((id): id is string => Boolean(id));
}

/**
 * Moves every scheduled instalment of the quote by `deltaPence` (never below 1p). Returns the
 * subscription they're paid by and the regular instalment now, which Stripe is sent as an
 * absolute amount (so a retried transaction sends the same one)
 */
export async function shiftScheduledInstalments(
  tx: Tx,
  quoteId: string,
  deltaPence: number,
): Promise<{ subscriptionId: string | null; instalmentPence: number } | null> {
  const rows = await tx
    .update(payments)
    .set({ amountPence: sql`greatest(1, ${payments.amountPence} + ${deltaPence})` })
    .where(and(eq(payments.quoteId, quoteId), eq(payments.status, "scheduled")))
    .returning({
      subscriptionId: payments.stripeSubscriptionId,
      amountPence: payments.amountPence,
      instalmentNumber: payments.instalmentNumber,
    });
  if (!rows.length) return null;
  const next = rows.reduce((a, b) => (b.instalmentNumber < a.instalmentNumber ? b : a));
  return { subscriptionId: next.subscriptionId, instalmentPence: next.amountPence };
}

/** The customer's change, unlocked (the top-up check locks it in its own transaction) */
/** The customer's change's policy, unlocked; null when the change isn't theirs */
export async function myChangePolicy(
  db: Db | Tx,
  changeId: string,
  customerId: string,
): Promise<{ policyId: string } | null> {
  const [row] = await db
    .select({ policyId: policyChanges.policyId })
    .from(policyChanges)
    .where(and(eq(policyChanges.id, changeId), eq(policyChanges.customerId, customerId)));
  return row ?? null;
}

export async function myChange(
  db: Db | Tx,
  changeId: string,
  customerId: string,
): Promise<{ status: string; stripeSessionId: string | null } | null> {
  const [row] = await db
    .select({ status: policyChanges.status, stripeSessionId: policyChanges.stripeSessionId })
    .from(policyChanges)
    .where(and(eq(policyChanges.id, changeId), eq(policyChanges.customerId, customerId)));
  return row ?? null;
}
