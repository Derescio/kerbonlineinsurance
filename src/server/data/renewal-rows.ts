import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";

import {
  auditLog,
  customers,
  drivers,
  jobs,
  payments,
  policies,
  policyChanges,
  priorClaims,
  properties,
  quoteItems,
  quotes,
  users,
  vehicles,
} from "#/server/db/schema";
import { todayIso } from "#/features/quote/schemas/dates";
import type { Db } from "#/server/db/client";
import type { Tx } from "#/server/db/tx";

import type { CarDetails, HomeDetails, PriorClaimDetail } from "./quote-rows";

// The rows behind a renewal (6.3e): the renewal quote item that links to a policy, the policy's
// own detail rows as a new quote saves them, and the policy's bundle partner. The renewal code in
// src/server/renewals/ calls these; nothing here checks who is asking.

/** The fixed key of a renewal's "pay to renew" email: queued once, and the sign it was asked */
export const paymentNeededKey = (quoteId: string) => `renewal-payment-needed:${quoteId}`;

export interface RenewalItem {
  itemId: string;
  quoteId: string;
  quoteReference: string;
  quoteStatus: string;
  validUntil: Date;
}

/** The quote item renewing the policy, whatever its quote's status, or null */
export async function renewalItemFor(tx: Tx, policyId: string): Promise<RenewalItem | null> {
  const [row] = await tx
    .select({
      itemId: quoteItems.id,
      quoteId: quotes.id,
      quoteReference: quotes.reference,
      quoteStatus: quotes.status,
      validUntil: quotes.validUntil,
    })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(eq(quoteItems.renewalOfPolicyId, policyId));
  return row ?? null;
}

/** The policies a renewal quote renews, by its items */
export async function policiesRenewedBy(tx: Tx, quoteId: string): Promise<string[]> {
  const rows = await tx
    .select({ policyId: quoteItems.renewalOfPolicyId })
    .from(quoteItems)
    .where(eq(quoteItems.quoteId, quoteId))
    .orderBy(asc(quoteItems.id));
  return rows.flatMap((r) => (r.policyId ? [r.policyId] : []));
}

/** The other policy on the policy's bundle, or null */
export async function bundlePartner(
  tx: Tx,
  policy: { id: string; bundleId: string | null },
): Promise<string | null> {
  if (!policy.bundleId) return null;
  const [row] = await tx
    .select({ id: policies.id })
    .from(policies)
    .where(and(eq(policies.bundleId, policy.bundleId), ne(policies.id, policy.id)));
  return row?.id ?? null;
}

export async function autoRenewOf(tx: Tx, policyId: string): Promise<boolean> {
  const [row] = await tx
    .select({ autoRenew: policies.autoRenew })
    .from(policies)
    .where(eq(policies.id, policyId));
  return row?.autoRenew ?? false;
}

export async function quotePostcode(tx: Tx, quoteId: string): Promise<string> {
  const [row] = await tx
    .select({ postcode: quotes.postcode })
    .from(quotes)
    .where(eq(quotes.id, quoteId));
  return row!.postcode;
}

/** A row as a new quote item saves it: without its own keys, item, product or times */
function detail<T extends Record<string, unknown>>(row: T) {
  const {
    id: _id,
    quoteItemId: _item,
    product: _product,
    createdAt: _created,
    updatedAt: _updated,
    isMain: _main,
    ...rest
  } = row as T & Record<string, unknown>;
  return rest;
}

/**
 * The item's car or home as saveQuote takes it: the vehicle, the drivers (the main driver first,
 * then named drivers in the order they were added) and past claims; or the property and its past
 * claims. Changes (6.3b, 6.3c) edit these rows in place, so they're the policy as it is now.
 */
export async function itemDetails(
  tx: Tx,
  quoteItemId: string,
  product: "car" | "home",
): Promise<CarDetails | HomeDetails> {
  const claims = (
    await tx
      .select()
      .from(priorClaims)
      .where(eq(priorClaims.quoteItemId, quoteItemId))
      .orderBy(asc(priorClaims.occurredOn), asc(priorClaims.id))
  ).map((c) => detail(c) as PriorClaimDetail);
  if (product === "home") {
    const [property] = await tx
      .select()
      .from(properties)
      .where(eq(properties.quoteItemId, quoteItemId));
    return {
      product: "home",
      property: detail(property!) as HomeDetails["property"],
      priorClaims: claims,
    };
  }
  const [vehicle] = await tx.select().from(vehicles).where(eq(vehicles.quoteItemId, quoteItemId));
  const driverRows = await tx
    .select()
    .from(drivers)
    .where(eq(drivers.quoteItemId, quoteItemId))
    .orderBy(sql`${drivers.isMain} desc`, asc(drivers.createdAt), asc(drivers.id));
  return {
    product: "car",
    vehicle: detail(vehicle!) as CarDetails["vehicle"],
    drivers: driverRows.map((d) => detail(d) as CarDetails["drivers"][number]),
    priorClaims: claims,
  };
}

/** The renewal item's car mileage, or null for a home */
export async function renewalMileage(tx: Tx, itemId: string): Promise<number | null> {
  const [row] = await tx
    .select({ annualMileage: vehicles.annualMileage })
    .from(vehicles)
    .where(eq(vehicles.quoteItemId, itemId));
  return row?.annualMileage ?? null;
}

/** Marks the renewal quote offered: its plan, its last moment, and each item's policy */
export async function markRenewalQuote(
  tx: Tx,
  quoteId: string,
  values: { paymentPlan: string | null; validUntil: Date; links: Map<string, string> },
): Promise<void> {
  await tx
    .update(quotes)
    .set({
      status: "renewal_offered",
      paymentPlan: values.paymentPlan,
      validUntil: values.validUntil,
    })
    .where(eq(quotes.id, quoteId));
  for (const [product, policyId] of values.links) {
    await tx
      .update(quoteItems)
      .set({ renewalOfPolicyId: policyId })
      .where(and(eq(quoteItems.quoteId, quoteId), eq(quoteItems.product, product)));
  }
}

export async function setQuoteStatus(tx: Tx, quoteId: string, status: string): Promise<void> {
  await tx.update(quotes).set({ status }).where(eq(quotes.id, quoteId));
}

/** A renewal quote that never mattered (cancelled before it was paid): gone, items and all */
export async function deleteRenewalQuote(tx: Tx, quoteId: string): Promise<void> {
  await tx.delete(quotes).where(eq(quotes.id, quoteId));
}

export interface RenewalChargeFacts {
  quoteStatus: string;
  validUntil: Date;
  /** Payment rows already written for the quote: it's been bought */
  paid: boolean;
  plan: string | null;
  totalPence: number;
  stripeCustomerId: string | null;
  ratingVersionIds: string[];
  /** The renewed policy's subscription, for a monthly plan */
  oldSubscriptionId: string | null;
  policyReference: string;
}

/** What taking a renewal's payment needs: its plan and total, the Stripe customer, the old plan */
export async function renewalChargeFacts(
  db: Db | Tx,
  quoteId: string,
): Promise<RenewalChargeFacts | null> {
  const [quote] = await db
    .select({
      quoteStatus: quotes.status,
      validUntil: quotes.validUntil,
      plan: quotes.paymentPlan,
      totalPence: quotes.totalPence,
      stripeCustomerId: customers.stripeCustomerId,
    })
    .from(quotes)
    .innerJoin(customers, eq(customers.id, quotes.customerId))
    .where(eq(quotes.id, quoteId));
  if (!quote) return null;
  const [paidRow] = await db
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.quoteId, quoteId))
    .limit(1);
  const items = await db
    .select({ ratingVersionId: quoteItems.ratingVersionId, policyId: quoteItems.renewalOfPolicyId })
    .from(quoteItems)
    .where(eq(quoteItems.quoteId, quoteId))
    .orderBy(asc(quoteItems.id));
  const policyIds = items.flatMap((i) => (i.policyId ? [i.policyId] : []));
  const old = policyIds.length
    ? await db
        .select({ quoteId: policies.quoteId, reference: policies.reference })
        .from(policies)
        .where(inArray(policies.id, policyIds))
    : [];
  const [sub] = old.length
    ? await db
        .select({ id: payments.stripeSubscriptionId })
        .from(payments)
        .where(
          and(
            inArray(
              payments.quoteId,
              old.map((p) => p.quoteId),
            ),
            isNotNull(payments.stripeSubscriptionId),
          ),
        )
        .limit(1)
    : [];
  return {
    quoteStatus: quote.quoteStatus,
    validUntil: quote.validUntil,
    paid: paidRow !== undefined,
    plan: quote.plan,
    totalPence: quote.totalPence,
    stripeCustomerId: quote.stripeCustomerId,
    ratingVersionIds: items.map((i) => i.ratingVersionId),
    oldSubscriptionId: sub?.id ?? null,
    policyReference: old.map((p) => p.reference).join(", "),
  };
}

/** The renewal quote's customer and their user, and its plan */
export async function renewalOwner(
  tx: Tx,
  quoteId: string,
): Promise<{ customerId: string; userId: string; plan: string | null } | null> {
  const [row] = await tx
    .select({ customerId: quotes.customerId, userId: customers.userId, plan: quotes.paymentPlan })
    .from(quotes)
    .innerJoin(customers, eq(customers.id, quotes.customerId))
    .where(eq(quotes.id, quoteId));
  return row ?? null;
}

/** Each renewal item's id and the policy it renews */
export async function renewalLinks(tx: Tx, quoteId: string): Promise<Map<string, string>> {
  const rows = await tx
    .select({ itemId: quoteItems.id, policyId: quoteItems.renewalOfPolicyId })
    .from(quoteItems)
    .where(eq(quoteItems.quoteId, quoteId));
  return new Map(rows.flatMap((r) => (r.policyId ? [[r.itemId, r.policyId] as const] : [])));
}

/** The policies, locked */
export async function lockPolicies(tx: Tx, ids: string[]) {
  if (ids.length === 0) return [];
  // By id, so two runs lock a bundle's two policies in one order
  return tx
    .select()
    .from(policies)
    .where(inArray(policies.id, ids))
    .orderBy(asc(policies.id))
    .for("update");
}

/** Whether any of the policies has a cancellation waiting for its day (6.3d) */
export async function hasScheduledCancellation(tx: Tx, policyIds: string[]): Promise<boolean> {
  if (policyIds.length === 0) return false;
  const [row] = await tx
    .select({ id: policyChanges.id })
    .from(policyChanges)
    .where(and(inArray(policyChanges.policyId, policyIds), eq(policyChanges.status, "scheduled")))
    .limit(1);
  return row !== undefined;
}

/** The policy's renewal offer and auto-renew saves, newest first (the renewal's consent) */
export async function renewalConsentRows(tx: Tx, policyId: string) {
  return tx
    .select({ action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityId, policyId),
        inArray(auditLog.action, ["policy.renewal_offered", "policy.renewal_updated"]),
      ),
    )
    .orderBy(desc(auditLog.id));
}

/**
 * Live policies the renewals job should offer: active, ending today or within the next 29 days
 * (30 days out, ends_on included), with no renewal item yet
 */
export async function policiesDueForOffer(
  db: Db | Tx,
  today: string,
  lastEnd: string,
  onlyReference: string | null = null,
): Promise<string[]> {
  const rows = await db
    .select({ id: policies.id })
    .from(policies)
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .where(
      and(
        eq(policies.status, "active"),
        // Synthetic customers (the 4.9 seed) have no cards and .invalid addresses: never renewed
        eq(users.isSynthetic, false),
        onlyReference ? eq(policies.reference, onlyReference) : undefined,
        inArray(policies.product, ["car", "home"]),
        sql`${policies.endsOn} >= ${today} and ${policies.endsOn} <= ${lastEnd}`,
        sql`not exists (select 1 from quote_items renewal where renewal.renewal_of_policy_id = ${policies.id})`,
      ),
    )
    .orderBy(asc(policies.endsOn), asc(policies.id));
  return rows.map((r) => r.id);
}

export interface OfferedRenewal {
  quoteId: string;
  validUntil: Date;
  /** The renewed policies' last day of cover (they share one in a bundle) */
  endsOn: string;
  /** Every renewed policy still wants to renew */
  autoRenew: boolean;
  /** The London day the renewal was priced (last re-priced) */
  offeredOn: string;
}

/** Every renewal quote still waiting for its payment; one policy's for an asOf test run */
export async function offeredRenewals(
  db: Db | Tx,
  onlyReference: string | null = null,
): Promise<OfferedRenewal[]> {
  const rows = await db
    .select({
      quoteId: quotes.id,
      validUntil: quotes.validUntil,
      endsOn: policies.endsOn,
      autoRenew: policies.autoRenew,
      createdAt: quotes.createdAt,
    })
    .from(quotes)
    .innerJoin(quoteItems, eq(quoteItems.quoteId, quotes.id))
    .innerJoin(policies, eq(policies.id, quoteItems.renewalOfPolicyId))
    .where(
      and(
        eq(quotes.status, "renewal_offered"),
        onlyReference ? eq(policies.reference, onlyReference) : undefined,
      ),
    )
    .orderBy(asc(quotes.validUntil), asc(quotes.id));
  const byQuote = new Map<string, OfferedRenewal>();
  for (const { createdAt, ...row } of rows) {
    const seen = byQuote.get(row.quoteId);
    if (seen) seen.autoRenew &&= row.autoRenew;
    else byQuote.set(row.quoteId, { ...row, offeredOn: todayIso(createdAt) });
  }
  return [...byQuote.values()];
}

/**
 * Drops the policy's offered renewal (6.3e, decision 14): a cancellation means there's nothing to
 * renew. In a bundle the partner's renewal goes with it, and the next run offers that one alone.
 */
export async function dropOfferedRenewal(tx: Tx, policyId: string): Promise<void> {
  const item = await renewalItemFor(tx, policyId);
  if (item?.quoteStatus === "renewal_offered") await deleteRenewalQuote(tx, item.quoteId);
}

export interface RenewalState {
  /** The renewal quote item, if one was ever offered */
  item: { id: string; quoteId: string; quoteStatus: string } | null;
  /** The latest offer's boxes and reason (policy.renewal_offered's changes) */
  offer: { pricePence: number; previousPence: number; per: "mo" | "yr"; reason: string } | null;
  /** The renewal item's car mileage */
  mileage: number | null;
  /** The customer was asked to pay it themselves */
  asked: boolean;
  /** Next year's policy, once bought */
  renewedBy: { reference: string; startsOn: string } | null;
  /** The policy this one renews */
  renewalOf: { reference: string } | null;
}

/** Everything Review renewal and the dates card read about a policy's renewal (6.3e) */
export async function renewalState(db: Db | Tx, policyId: string): Promise<RenewalState> {
  const [item] = await db
    .select({ id: quoteItems.id, quoteId: quotes.id, quoteStatus: quotes.status })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(eq(quoteItems.renewalOfPolicyId, policyId));
  const [offered] = await db
    .select({ changes: auditLog.changes })
    .from(auditLog)
    .where(and(eq(auditLog.entityId, policyId), eq(auditLog.action, "policy.renewal_offered")))
    .orderBy(desc(auditLog.id))
    .limit(1);
  const [vehicle] = item
    ? await db
        .select({ annualMileage: vehicles.annualMileage })
        .from(vehicles)
        .where(eq(vehicles.quoteItemId, item.id))
    : [];
  const [asked] = item
    ? await db
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.idempotencyKey, paymentNeededKey(item.quoteId)))
        .limit(1)
    : [];
  const [renewedBy] = await db
    .select({ reference: policies.reference, startsOn: policies.startsOn })
    .from(policies)
    .where(eq(policies.renewalOfPolicyId, policyId));
  const [self] = await db
    .select({ renewalOfPolicyId: policies.renewalOfPolicyId })
    .from(policies)
    .where(eq(policies.id, policyId));
  const [renewalOf] = self?.renewalOfPolicyId
    ? await db
        .select({ reference: policies.reference })
        .from(policies)
        .where(eq(policies.id, self.renewalOfPolicyId))
    : [];
  const changes = offered?.changes as RenewalState["offer"] | undefined;
  return {
    item: item ?? null,
    offer: changes && typeof changes.reason === "string" ? changes : null,
    mileage: vehicle?.annualMileage ?? null,
    asked: asked !== undefined,
    renewedBy: renewedBy ?? null,
    renewalOf: renewalOf ?? null,
  };
}

/** Saves the customer's renewal choice on the policy (6.3e, decision 7) */
export async function setAutoRenew(tx: Tx, policyId: string, autoRenew: boolean): Promise<void> {
  await tx.update(policies).set({ autoRenew }).where(eq(policies.id, policyId));
}

/**
 * The other product's live policy that will carry on by renewing: active, not ended, set to
 * auto-renew, with no cancellation waiting. A renewal keeps its multi-policy saving while one exists,
 * though that policy ends a few days first (Damion's manual check, 30 Nov 2026). The earliest.
 */
export async function renewingOtherPolicy(
  tx: Tx,
  customerId: string,
  product: "car" | "home",
  today: string,
): Promise<{ id: string } | null> {
  const [row] = await tx
    .select({ id: policies.id })
    .from(policies)
    .where(
      and(
        eq(policies.customerId, customerId),
        eq(policies.product, product === "car" ? "home" : "car"),
        eq(policies.status, "active"),
        eq(policies.autoRenew, true),
        sql`${policies.endsOn} >= ${today}`,
        sql`not exists (select 1 from policy_changes c where c.policy_id = ${policies.id} and c.status = 'scheduled')`,
      ),
    )
    .orderBy(asc(policies.createdAt), asc(policies.id))
    .limit(1);
  return row ?? null;
}
