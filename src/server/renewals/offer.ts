import { longDay } from "#/features/account/overview-model";
import { todayIso } from "#/features/quote/schemas/dates";
import { formatPounds, monthlyPayment } from "#/features/rating/money";
import {
  priceQuote,
  withSingleItemSaving,
  type PricedItem,
  type PricedQuote,
  type QuoteItemRequest,
} from "#/features/rating/price-quote";
import { Tables } from "#/features/rating/tables";
import { audit } from "#/server/audit/audit";
import { authUrls } from "#/server/auth/origins";
import { earningPolicy } from "#/server/data/multi-policy-rows";
import { loadPolicyForChange, type StoredPolicy } from "#/server/data/policy-change-rows";
import type { CarDetails } from "#/server/data/quote-rows";
import { getRatingTables, versionInForce, type RatingTables } from "#/server/data/reference";
import {
  autoRenewOf,
  bundlePartner,
  deleteRenewalQuote,
  itemDetails,
  markRenewalQuote,
  policiesRenewedBy,
  quotePostcode,
  renewalItemFor,
  renewalMileage,
  renewingOtherPolicy,
  setQuoteStatus,
} from "#/server/data/renewal-rows";
import { saveQuote } from "#/server/data/save-quote";
import type { Tx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { queueEmail } from "#/server/jobs/email";
import { londonMidnight } from "#/server/policy-changes/cancel";
import { itemRequest } from "#/server/policy-changes/price";

import { nextYearRows, reasonLine, renewalDays, renewalStage } from "./renewal";

// Offering a renewal (6.3e, decisions 1, 4, 5, 9 and 14). 30 days before a policy ends its next
// year is priced, on the rating version in force on the new start day, from the policy's rows as
// they are now (with a year on the ages and the no-claims), and saved as a `renewal_offered` quote
// whose items each name the policy they renew. A bundle's two policies renew on one quote when
// both renew; one that opted out is priced on its own. The customer gets the price and the reason.

export type OfferResult =
  | { status: "offered"; quoteId: string; jobIds: number[] }
  | {
      status: "skipped";
      why:
        | "missing"
        | "not_active"
        | "not_due"
        | "cancellation_scheduled"
        | "payment_owed"
        | "already_offered"
        | "not_quoted";
    };

type Skip = Extract<OfferResult, { status: "skipped" }>["why"];

const policyUrl = (reference: string) =>
  `${authUrls(getAuthEnv()).baseURL}/account/policies/${reference}`;

/** Why a policy can't be offered a renewal today, or null when it can */
async function whyNot(
  tx: Tx,
  stored: StoredPolicy | null,
  today: string,
  /** A re-price of an offer already made: the date window was checked when it was offered */
  anyDay = false,
): Promise<Skip | null> {
  if (!stored) return "missing";
  if (stored.policy.status !== "active") return "not_active";
  const stage = renewalStage(stored.policy.endsOn, today);
  if (!anyDay && stage !== "offer" && stage !== "charge") return "not_due";
  if (stored.scheduledCancellation) return "cancellation_scheduled";
  if (stored.failedInstalments > 0) return "payment_owed";
  if (await renewalItemFor(tx, stored.policy.id)) return "already_offered";
  return null;
}

/** The policy's car plate or "make model", or its home's first line (the email's {thing}) */
export function thingOf(stored: StoredPolicy, details: { property?: { addressLine1: string } }) {
  if (stored.product === "car") {
    return stored.vehicle.registration ?? `${stored.vehicle.make} ${stored.vehicle.model}`;
  }
  return details.property?.addressLine1 ?? "your home";
}

/** A year's money as the customer pays it: "£38.20 a month" or "£458.40 a year" */
export function perPlan(plan: string | null, totalPence: number, creditRate: number) {
  return plan === "monthly"
    ? { pence: monthlyPayment(totalPence, creditRate), per: "mo" as const }
    : { pence: totalPence, per: "yr" as const };
}

const words = (amount: { pence: number; per: "mo" | "yr" }) =>
  `${formatPounds(amount.pence)} a ${amount.per === "mo" ? "month" : "year"}`;

const factorsOf = (item: PricedItem) =>
  Object.fromEntries(item.factors.map((f) => [f.factor, f.multiplier]));

/** The policy priced today on its own version, as it stands: "this year", with its factors */
export function thisYear(stored: StoredPolicy, tables: RatingTables, today: string) {
  const { request } = itemRequest(stored, tables, today);
  const t = new Tables(tables);
  let priced = priceQuote([request]);
  if (stored.quote.bundleDiscountPence > 0) {
    priced = withSingleItemSaving(priced, t.param("bundle_discount_rate"), t.param("ipt_rate"));
  }
  const item = priced.items[0]!;
  return {
    totalPence: item.selected?.totalPence ?? null,
    factors: factorsOf(item),
    creditRate: t.param("monthly_credit_charge_rate"),
  };
}

export interface RenewalPrice {
  thisYear: { pence: number; per: "mo" | "yr" };
  next: { pence: number; per: "mo" | "yr" };
  reason: string;
}

/** The two boxes and the reason line, from this year's pricing and next year's item */
export function renewalPrice(
  stored: StoredPolicy,
  before: ReturnType<typeof thisYear>,
  next: {
    totalPence: number;
    factors: Record<string, number>;
    creditRate: number;
    ratingVersionId: string;
    priceChangeReason: string | null;
    noClaimsYears: number | null;
  },
): RenewalPrice {
  const plan = stored.quote.paymentPlan;
  const was = perPlan(plan, before.totalPence ?? next.totalPence, before.creditRate);
  const will = perPlan(plan, next.totalPence, next.creditRate);
  return {
    thisYear: was,
    next: will,
    reason: reasonLine({
      plan: plan === "monthly" ? "monthly" : "annual",
      beforePence: was.pence,
      afterPence: will.pence,
      factorsBefore: before.factors,
      factorsAfter: next.factors,
      versionChanged: next.ratingVersionId !== stored.ratingVersionId,
      priceChangeReason: next.priceChangeReason,
      noClaimsYears: next.noClaimsYears,
    }),
  };
}

const mainNoClaims = (stored: StoredPolicy) =>
  stored.product === "car" ? (stored.drivers.find((d) => d.isMain)?.noClaimsYears ?? null) : null;

/**
 * Prices and saves the renewal quote for these policies (one, or a bundle's two), returning its id
 * and each policy's price, or null when an item no longer prices online. Mileage is next year's
 * per policy, when the customer has given one.
 */
async function writeRenewalQuote(
  tx: Tx,
  group: StoredPolicy[],
  now: Date,
  mileage: Map<string, number>,
): Promise<{ quoteId: string; reference: string; prices: Map<string, RenewalPrice> } | null> {
  const first = group[0]!;
  const { startsOn } = renewalDays(first.policy.endsOn);
  const today = todayIso(now);

  const nextRows = group.map((s) => nextYearRows(s, { annualMileage: mileage.get(s.policy.id) }));
  const versions = new Map<string, Awaited<ReturnType<typeof versionInForce>>>();
  const requests: QuoteItemRequest[] = [];
  for (const rows of nextRows) {
    const version = await versionInForce(tx, rows.product, startsOn);
    if (!version) throw new Error(`No ${rows.product} rating version for ${startsOn}`);
    versions.set(rows.product, version);
    requests.push(itemRequest(rows, await getRatingTables(tx, version.id), startsOn).request);
  }
  let priced: PricedQuote;
  try {
    priced = priceQuote(requests);
  } catch (error) {
    // Next year's rates can't price what's on file (a home bought on v1 has no occupation, a car
    // a band the new tables lack): it can't be renewed online, as 6.3c refuses such a change
    if (error instanceof Error && /unknown|has no band/.test(error.message)) return null;
    throw error;
  }
  let bundlePolicyId: string | null = null;
  if (group.length === 1) {
    // The 6.1b saving carries on while the other product's policy is still live then, or will be
    // by renewing itself (it may end a few days before this one)
    const earning =
      (await earningPolicy(tx, first.policy.customerId, first.product, startsOn)) ??
      (await renewingOtherPolicy(tx, first.policy.customerId, first.product, today));
    if (earning) {
      const t = new Tables(requests[0]!.tables);
      priced = withSingleItemSaving(priced, t.param("bundle_discount_rate"), t.param("ipt_rate"));
      bundlePolicyId = earning.id;
    }
  }
  if (priced.items.some((item) => item.outcome !== "quoted" || !item.selected)) return null;

  const items = [];
  for (const [i, stored] of group.entries()) {
    const details = await itemDetails(tx, stored.policy.quoteItemId, stored.product);
    const rows = nextRows[i]!;
    if (details.product === "car" && rows.product === "car") {
      const main = rows.drivers.find((d) => d.isMain)!;
      (details as CarDetails).vehicle.annualMileage = rows.vehicle.annualMileage;
      details.drivers[0]!.noClaimsYears = main.noClaimsYears;
    }
    items.push({ startDate: startsOn, voluntaryExcessPence: stored.voluntaryExcessPence, details });
  }
  const saved = await saveQuote(tx, {
    customerId: first.policy.customerId,
    postcode: await quotePostcode(tx, first.policy.quoteId),
    priced,
    items,
    bundlePolicyId,
    // A renewal keeps the channel of the visit that bought the policy (6.14, decision 11)
    acquisition: first.quote.acquisition,
    now,
  });
  await markRenewalQuote(tx, saved.quoteId, {
    paymentPlan: first.quote.paymentPlan,
    // Pay to renew works until the end of the last day of cover (decision 6)
    validUntil: londonMidnight(startsOn),
    links: new Map(group.map((s) => [s.product, s.policy.id])),
  });

  const prices = new Map<string, RenewalPrice>();
  for (const [i, stored] of group.entries()) {
    const item = priced.items[i]!;
    const version = versions.get(stored.product)!;
    const before = thisYear(stored, await getRatingTables(tx, stored.ratingVersionId), today);
    const grown = mainNoClaims(nextRows[i]!);
    prices.set(
      stored.policy.id,
      renewalPrice(stored, before, {
        totalPence: item.selected!.totalPence,
        factors: factorsOf(item),
        creditRate: new Tables(requests[i]!.tables).param("monthly_credit_charge_rate"),
        ratingVersionId: version!.id,
        priceChangeReason: version!.priceChangeReason,
        noClaimsYears: grown !== null && grown !== mainNoClaims(stored) ? grown : null,
      }),
    );
  }
  return { quoteId: saved.quoteId, reference: saved.reference, prices };
}

/** The bundle partner that renews alongside the policy, when it can and wants to */
async function partnerFor(tx: Tx, stored: StoredPolicy, today: string, anyDay: boolean) {
  const partnerId = await bundlePartner(tx, stored.policy);
  if (!partnerId || !(await autoRenewOf(tx, partnerId))) return null;
  const partner = await loadPolicyForChange(tx, partnerId);
  if ((await whyNot(tx, partner, today, anyDay)) !== null) return null;
  return partner!.policy.endsOn === stored.policy.endsOn ? partner : null;
}

/**
 * Offers the policy's renewal (and its bundle partner's, on the same quote, when both renew),
 * with audit and, unless `email` is false (a re-price), the renewal_offered email per policy.
 */
export async function offerRenewal(
  tx: Tx,
  policyId: string,
  now: Date,
  opts: { email?: boolean; mileage?: Map<string, number>; reprice?: boolean } = {},
): Promise<OfferResult> {
  const today = todayIso(now);
  const stored = await loadPolicyForChange(tx, policyId);
  const anyDay = opts.reprice === true;
  const why = await whyNot(tx, stored, today, anyDay);
  if (why) return { status: "skipped", why };
  const renews = await autoRenewOf(tx, policyId);
  const partner = renews ? await partnerFor(tx, stored!, today, anyDay) : null;
  // In the bundle's own order, so a re-offer from either policy writes the same quote
  const group = [stored!, ...(partner ? [partner] : [])].sort((a, b) =>
    a.policy.quoteItemId < b.policy.quoteItemId ? -1 : 1,
  );

  const written = await writeRenewalQuote(tx, group, now, opts.mileage ?? new Map());
  if (!written) return { status: "skipped", why: "not_quoted" };

  const jobIds: number[] = [];
  // Taken on the payment day, or the day after the offer when that's later (a late offer)
  const { paymentDay: due } = renewalDays(stored!.policy.endsOn);
  const nextDay = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  const paymentDay = due > today ? due : nextDay;
  for (const s of group) {
    const price = written.prices.get(s.policy.id)!;
    await audit(tx, {
      actor: null,
      action: "policy.renewal_offered",
      entityId: s.policy.id,
      changes: {
        renewalQuoteReference: written.reference,
        // What Review renewal shows: the two boxes and the reason line (amounts and words, no names)
        pricePence: price.next.pence,
        previousPence: price.thisYear.pence,
        per: price.next.per,
        reason: price.reason,
        ratingVersion: (await versionInForce(tx, s.product, renewalDays(s.policy.endsOn).startsOn))!
          .version,
      },
    });
    if (opts.email === false) continue;
    const autoRenew = await autoRenewOf(tx, s.policy.id);
    const details = await itemDetails(tx, s.policy.quoteItemId, s.product);
    const paymentLine = autoRenew
      ? `We’ll take ${formatPounds(price.next.pence)} on ${longDay(paymentDay)}. Check your details are still right, and change anything in your account before then.`
      : `You’ve chosen not to renew, so your cover ends on ${longDay(s.policy.endsOn)}.`;
    jobIds.push(
      await queueEmail(
        tx,
        {
          to: s.customer.email,
          template: "renewal_offered",
          params: {
            name: s.customer.firstName,
            thing: thingOf(s, details as { property?: { addressLine1: string } }),
            policyReference: s.policy.reference,
            thisYear: words(price.thisYear),
            nextYear: words(price.next),
            reasonLine: price.reason,
            paymentLine,
            url: policyUrl(s.policy.reference),
          },
        },
        now,
      ),
    );
  }
  return { status: "offered", quoteId: written.quoteId, jobIds };
}

/**
 * Prices the policy's offered renewal again from the policy as it is now (after a change, or a
 * new auto-renew choice), keeping each policy's renewal mileage unless a new one is given. The old
 * quote is dropped and a new one written, with audit and no second email.
 */
export async function repriceRenewal(
  tx: Tx,
  policyId: string,
  now: Date,
  opts: { annualMileage?: number } = {},
): Promise<OfferResult | null> {
  const item = await renewalItemFor(tx, policyId);
  if (!item || item.quoteStatus !== "renewal_offered") return null;
  const renewed = await policiesRenewedBy(tx, item.quoteId);
  // The partner may have its own quote (it opted out); re-group both
  const partner = await bundlePartner(tx, {
    id: policyId,
    bundleId: (await loadPolicyForChange(tx, policyId))?.policy.bundleId ?? null,
  });
  const partnerItem = partner ? await renewalItemFor(tx, partner) : null;
  const quoteIds = new Set([item.quoteId]);
  if (partnerItem?.quoteStatus === "renewal_offered") quoteIds.add(partnerItem.quoteId);

  const mileage = new Map<string, number>();
  for (const quoteId of quoteIds) {
    for (const id of await policiesRenewedBy(tx, quoteId)) {
      const own = await renewalItemFor(tx, id);
      const miles = own ? await renewalMileage(tx, own.itemId) : null;
      if (miles !== null) mileage.set(id, miles);
      if (!renewed.includes(id)) renewed.push(id);
    }
  }
  if (opts.annualMileage !== undefined) mileage.set(policyId, opts.annualMileage);
  for (const quoteId of quoteIds) await deleteRenewalQuote(tx, quoteId);

  let result: OfferResult | null = null;
  for (const id of renewed) {
    const offered = await offerRenewal(tx, id, now, { email: false, mileage, reprice: true });
    if (id === policyId || !result) result = offered;
  }
  return result;
}

/**
 * Ends a renewal that won't happen. A cancellation drops the quote, so a withdrawn cancellation
 * can be offered again; opting out or not paying keeps it, expired, as retention data, with
 * renewal_lapsed on each policy.
 */
export async function expireRenewal(
  tx: Tx,
  quoteId: string,
  why: "opted_out" | "unpaid" | "cancelled",
  _now: Date,
): Promise<void> {
  if (why === "cancelled") {
    await deleteRenewalQuote(tx, quoteId);
    return;
  }
  const renewed = await policiesRenewedBy(tx, quoteId);
  await setQuoteStatus(tx, quoteId, "expired");
  for (const policyId of renewed) {
    await audit(tx, {
      actor: null,
      action: "policy.renewal_lapsed",
      entityId: policyId,
      changes: { why },
    });
  }
}
