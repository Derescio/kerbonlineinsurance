import { and, asc, count, desc, eq, isNull, ne, sql, type AnyColumn, type SQL } from "drizzle-orm";

import type { Actor } from "#/server/auth/actor";
import type { Db } from "#/server/db/client";

import { todayIso } from "#/features/quote/schemas/dates";
import {
  priceQuote,
  quoteTotals,
  ratingHits,
  type PricedItem,
  type QuoteItemRequest,
  type QuoteTotals,
  type TotalsLine,
} from "#/features/rating/price-quote";
import {
  businesses,
  drivers,
  policies,
  policyApprovals,
  policyChanges,
  properties,
  quoteItemAddons,
  quoteItemOptions,
  quoteItems,
  quotes,
  underwritingDecisions,
  vehicles,
} from "#/server/db/schema";
import type { CoverLevel, Product } from "#/server/db/schema/values";
import { withTx, type Tx } from "#/server/db/tx";
import {
  businessInputsFromRows,
  carInputsFromPolicy,
  homeInputsFromPolicy,
  type BusinessRatingRows,
  type CommonRatingRows,
  type HomeRatingRows,
  type PolicyRatingRows,
} from "#/server/policy-changes/inputs";

import { Tables } from "#/features/rating/tables";

import { earningPolicy } from "./multi-policy-rows";
import {
  acceptedHit,
  approvalsFromHits,
  insertApprovals,
  liveApprovals,
  syncLoading,
  vehicleKey,
  type ApprovalSubjects,
  type NewApproval,
} from "./policy-approval-rows";
import { quoteStatus } from "./quote-rows";
import { getRatingTables, type RatingTables } from "./reference";

// The rows behind a referral decision (6.11): an item's rating request rebuilt from its detail rows,
// shared with 6.3b's policy loader. Nothing here checks who is asking.

export type ItemRatingRows =
  | ({ product: "car" } & PolicyRatingRows)
  | ({ product: "home" } & HomeRatingRows)
  | ({ product: "business" } & BusinessRatingRows);

/**
 * A quote item's detail rows as it's rated: the car and its drivers (main first, then in the order
 * entered), the home, or the business. `postcode` is where a car is kept or a business is; a home
 * is rated at its own. Null when the rows are missing.
 */
export async function itemDetailRows(
  tx: Tx,
  quoteItemId: string,
  product: Product,
  common: CommonRatingRows & { postcode: string },
): Promise<ItemRatingRows | null> {
  const { postcode, ...rated } = common;
  if (product === "home") {
    const [home] = await tx
      .select()
      .from(properties)
      .where(eq(properties.quoteItemId, quoteItemId));
    if (!home) return null;
    return {
      ...rated,
      product: "home",
      property: {
        postcode: home.postcode,
        propertyType: home.propertyType,
        yearBuilt: home.yearBuilt,
        bedrooms: home.bedrooms,
        rebuildCostPence: home.rebuildCostPence,
        contentsValuePence: home.contentsValuePence,
        valuablesPence: home.valuablesPence,
        hasAlarm: home.hasAlarm,
        alarmType: home.alarmType,
        windowLocks: home.windowLocks,
        hasSmokeAlarm: home.hasSmokeAlarm,
        lockType: home.lockType,
        pastClaims: home.pastClaims,
        occupation: home.occupation,
      },
    };
  }
  if (product === "business") {
    const [business] = await tx
      .select()
      .from(businesses)
      .where(eq(businesses.quoteItemId, quoteItemId));
    if (!business) return null;
    return {
      ...rated,
      postcode,
      product: "business",
      business: {
        tradeClass: business.tradeClass,
        turnoverPence: business.turnoverPence,
        employees: business.employees,
      },
    };
  }
  const [vehicle] = await tx.select().from(vehicles).where(eq(vehicles.quoteItemId, quoteItemId));
  if (!vehicle) return null;
  const driverRows = await tx
    .select()
    .from(drivers)
    .where(eq(drivers.quoteItemId, quoteItemId))
    .orderBy(sql`${drivers.isMain} desc`, asc(drivers.createdAt), asc(drivers.id));
  return {
    ...rated,
    postcode,
    product: "car",
    vehicle: {
      catalogueVariantId: vehicle.catalogueVariantId,
      make: vehicle.make,
      model: vehicle.model,
      registration: vehicle.registration,
      year: vehicle.year,
      insuranceGroup: vehicle.insuranceGroup,
      fuelType: vehicle.fuelType,
      valuePence: vehicle.valuePence,
      annualMileage: vehicle.annualMileage,
      usage: vehicle.usage,
      overnightLocation: vehicle.overnightLocation,
    },
    drivers: driverRows.map((d) => ({
      id: d.id,
      isMain: d.isMain,
      dateOfBirth: d.dateOfBirth,
      occupation: d.occupation,
      licenceYears: d.licenceYears,
      noClaimsYears: d.noClaimsYears,
      pastClaims: d.pastClaims,
    })),
  };
}

/**
 * True when the quote item isn't cover the customer already holds (6.1c decision 21, 6.11b decision
 * 18): no live policy of theirs on the same registration, or the same address line and postcode.
 * 6.1c's model-only match (a car with no plate) isn't made here.
 */
export function heldCoverSql(itemId: AnyColumn, customerId: AnyColumn): SQL {
  return sql`not exists (
    select 1 from policies p
    join vehicles hv on hv.quote_item_id = p.quote_item_id
    join vehicles iv on iv.quote_item_id = ${itemId}
    where p.customer_id = ${customerId} and p.status = 'active'
      and p.ends_on >= (now() at time zone 'Europe/London')::date
      and iv.registration is not null and hv.registration is not null
      and upper(replace(hv.registration, ' ', '')) = upper(replace(iv.registration, ' ', ''))
  ) and not exists (
    select 1 from policies p
    join properties hp on hp.quote_item_id = p.quote_item_id
    join properties ip on ip.quote_item_id = ${itemId}
    where p.customer_id = ${customerId} and p.status = 'active'
      and p.ends_on >= (now() at time zone 'Europe/London')::date
      and lower(trim(hp.address_line1)) = lower(trim(ip.address_line1))
      and upper(replace(hp.postcode, ' ', '')) = upper(replace(ip.postcode, ' ', ''))
  )`;
}

/** Changes waiting for review the actor may decide: their part of the nav badge (6.11b) */
async function waitingChangeCount(db: Db | Tx, actor: Actor): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(policyChanges)
    .innerJoin(policies, eq(policies.id, policyChanges.policyId))
    .where(
      and(
        eq(policyChanges.status, "referred"),
        eq(policies.status, "active"),
        sql`${policies.endsOn} > (now() at time zone 'Europe/London')::date`,
        actor.customerId === null ? undefined : ne(policyChanges.customerId, actor.customerId),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Waiting referrals the actor may decide, own quotes and renewals left out: the nav badge (6.11).
 * Quote items for cover the customer holds are left out, and referred changes counted (6.11b).
 */
export async function waitingCount(db: Db | Tx, actor: Actor): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(
      and(
        eq(quoteItems.outcome, "referred"),
        isNull(quoteItems.renewalOfPolicyId),
        actor.customerId === null ? undefined : ne(quotes.customerId, actor.customerId),
        heldCoverSql(quoteItems.id, quotes.customerId),
      ),
    );
  return (row?.n ?? 0) + (await waitingChangeCount(db, actor));
}

/** A version's parameter, or a default when a test's bare version has none */
export function paramOr(tables: RatingTables, name: string, fallback: number): number {
  const value = tables.parameters?.[name];
  return typeof value === "number" ? value : fallback;
}

export interface Retotalled extends QuoteTotals {
  status: ReturnType<typeof quoteStatus>;
  bundlePolicyId: string | null;
}

/**
 * The quote's money and status from its items as stored (6.11, decision 11), or with one item
 * replaced by a preview or a new price: `quoteTotals()` over the quoted items' selected tiers and
 * add-ons, with the 6.1b multi-policy saving when exactly one item is quoted and the customer holds
 * an active policy of the other product today.
 */
export async function retotal(
  tx: Tx,
  quoteId: string,
  today: string,
  replace?: { quoteItemId: string; item: PricedItem },
): Promise<Retotalled> {
  const [quote] = await tx
    .select({ customerId: quotes.customerId })
    .from(quotes)
    .where(eq(quotes.id, quoteId));
  const items = await tx
    .select({
      id: quoteItems.id,
      product: quoteItems.product,
      outcome: quoteItems.outcome,
      ratingVersionId: quoteItems.ratingVersionId,
      premiumPence: quoteItemOptions.annualPremiumPence,
    })
    .from(quoteItems)
    .leftJoin(
      quoteItemOptions,
      and(
        eq(quoteItemOptions.id, quoteItems.selectedOptionId),
        eq(quoteItemOptions.quoteItemId, quoteItems.id),
      ),
    )
    .where(eq(quoteItems.quoteId, quoteId))
    .orderBy(asc(quoteItems.product));
  const addons = await tx
    .select({ quoteItemId: quoteItemAddons.quoteItemId, pence: quoteItemAddons.annualPricePence })
    .from(quoteItemAddons)
    .innerJoin(quoteItems, eq(quoteItems.id, quoteItemAddons.quoteItemId))
    .where(and(eq(quoteItems.quoteId, quoteId), eq(quoteItemAddons.selected, true)));
  const addonsOf = (id: string) =>
    addons.filter((a) => a.quoteItemId === id).reduce((sum, a) => sum + a.pence, 0);

  const lines: TotalsLine[] = [];
  const outcomes: PricedItem["outcome"][] = [];
  let singleRate = 0;
  for (const i of items) {
    const replaced = replace?.quoteItemId === i.id ? replace.item : null;
    const outcome = (replaced?.outcome ?? i.outcome) as PricedItem["outcome"];
    outcomes.push(outcome);
    if (outcome !== "quoted") continue;
    const tables = await getRatingTables(tx, i.ratingVersionId);
    const premiumPence = replaced ? replaced.selected!.premiumPence : (i.premiumPence ?? 0);
    const addonsPence = replaced ? replaced.selected!.addonsPence : addonsOf(i.id);
    const bundleRate = paramOr(tables, "bundle_discount_rate", 0);
    singleRate = bundleRate;
    lines.push({
      product: i.product as Product,
      premiumPence,
      addonsPence,
      iptRate: paramOr(tables, "ipt_rate", 0),
      feePence: paramOr(tables, "fee_pence", 0),
      bundleRate,
    });
  }

  let bundlePolicyId: string | null = null;
  const only = lines.length === 1 ? lines[0]! : null;
  if (only && (only.product === "car" || only.product === "home")) {
    const earning = await earningPolicy(tx, quote!.customerId, only.product, today);
    bundlePolicyId = earning?.id ?? null;
  }
  const totals = quoteTotals(lines, bundlePolicyId ? singleRate : undefined);
  return { ...totals, status: quoteStatus(outcomes), bundlePolicyId };
}

/**
 * A saved item's rating request, rebuilt as of the London day it was saved (6.11, decision 11):
 * its own rating version, cover level, chosen add-ons and voluntary excess, and ages on that day,
 * so pricing it again gives the price it was saved with. Null for a missing item or one with no
 * cover level chosen.
 */
export async function itemRequest(
  tx: Tx,
  quoteItemId: string,
): Promise<{ request: QuoteItemRequest; savedOn: string } | null> {
  const [item] = await tx
    .select({
      product: quoteItems.product,
      ratingVersionId: quoteItems.ratingVersionId,
      voluntaryExcessPence: quoteItems.voluntaryExcessPence,
      createdAt: quoteItems.createdAt,
      coverLevel: quoteItemOptions.coverLevel,
      postcode: quotes.postcode,
    })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .innerJoin(
      quoteItemOptions,
      and(
        eq(quoteItemOptions.id, quoteItems.selectedOptionId),
        eq(quoteItemOptions.quoteItemId, quoteItems.id),
      ),
    )
    .where(eq(quoteItems.id, quoteItemId));
  if (!item) return null;

  const addons = await tx
    .select({ addon: quoteItemAddons.addon })
    .from(quoteItemAddons)
    .where(and(eq(quoteItemAddons.quoteItemId, quoteItemId), eq(quoteItemAddons.selected, true)))
    .orderBy(asc(quoteItemAddons.addon));
  const common = {
    coverLevel: item.coverLevel as CoverLevel,
    addons: addons.map((a) => a.addon),
    voluntaryExcessPence: item.voluntaryExcessPence ?? 0,
    postcode: item.postcode,
  };
  const rows = await itemDetailRows(tx, quoteItemId, item.product as Product, common);
  if (!rows) return null;

  const savedOn = todayIso(item.createdAt);
  const tables = await getRatingTables(tx, item.ratingVersionId);
  const base = { tables, coverLevel: common.coverLevel, addons: common.addons };
  let request: QuoteItemRequest;
  switch (rows.product) {
    case "car":
      request = { ...base, product: "car", inputs: carInputsFromPolicy(rows, savedOn).inputs };
      break;
    case "home":
      request = { ...base, product: "home", inputs: homeInputsFromPolicy(rows) };
      break;
    case "business":
      request = { ...base, product: "business", inputs: businessInputsFromRows(rows) };
      break;
  }
  return { request, savedOn };
}

/** The item's drivers, main first then named in the order they were added (as rating orders them) */
async function driverIdsOf(tx: Tx, quoteItemId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: drivers.id })
    .from(drivers)
    .where(eq(drivers.quoteItemId, quoteItemId))
    .orderBy(sql`${drivers.isMain} desc`, asc(drivers.createdAt), asc(drivers.id));
  return rows.map((r) => r.id);
}

/**
 * What a handler accepted on a quote item they approved (6.11b, decision 16b): every referral rule
 * its saved details trip on its own rating version, on its subject, plus the premium maximum when
 * that was still in the way, up to the premium bought. Null when no handler approved it.
 */
export async function boughtItemApprovals(
  tx: Tx,
  quoteItemId: string,
): Promise<{ decisionId: number; loadingPercent: number; approvals: NewApproval[] } | null> {
  const [decision] = await tx
    .select({
      id: underwritingDecisions.id,
      outcome: underwritingDecisions.outcome,
      decidedBy: underwritingDecisions.decidedBy,
      loadingPercent: underwritingDecisions.loadingPercent,
    })
    .from(underwritingDecisions)
    .where(eq(underwritingDecisions.quoteItemId, quoteItemId))
    .orderBy(desc(underwritingDecisions.createdAt), desc(underwritingDecisions.id))
    .limit(1);
  if (!decision || decision.outcome !== "quoted" || !decision.decidedBy) return null;
  const built = await itemRequest(tx, quoteItemId);
  if (!built) return null;
  const { request } = built;
  const subjects: ApprovalSubjects =
    request.product === "car"
      ? {
          vehicleKey: vehicleKey((await vehicleOf(tx, quoteItemId))!),
          driverIds: await driverIdsOf(tx, quoteItemId),
          policyKey: quoteItemId,
        }
      : request.product === "home"
        ? { propertyId: quoteItemId, policyKey: quoteItemId }
        : { businessId: quoteItemId, policyKey: quoteItemId };
  const t = new Tables(request.tables);
  const hits = ratingHits(t, request).filter((h) => h.outcome === "referred");
  const approvals = approvalsFromHits(hits, subjects);
  const accepted = approvals
    .map((a) => acceptedHit(a, subjects))
    .filter((a): a is NonNullable<typeof a> => a !== null);
  const loadingPercent = decision.loadingPercent ?? 0;
  const priced = priceQuote([{ ...request, approvals: accepted, loadingPercent }]).items[0]!;
  if (priced.reasonCode === "premium_above_max") {
    const option = priced.options.find((o) => o.coverLevel === request.coverLevel);
    approvals.push({
      reasonCode: "premium_above_max",
      subject: "policy",
      subjectKey: quoteItemId,
      driverId: null,
      approvedFigure: option?.annualPremiumPence ?? null,
    });
  }
  return { decisionId: decision.id, loadingPercent, approvals };
}

async function vehicleOf(tx: Tx, quoteItemId: string) {
  const [row] = await tx
    .select({
      registration: vehicles.registration,
      catalogueVariantId: vehicles.catalogueVariantId,
    })
    .from(vehicles)
    .where(eq(vehicles.quoteItemId, quoteItemId));
  return row ?? null;
}

/**
 * A new policy's approvals, live from the start (6.11b, decisions 16 and 16b): a renewal copies the
 * policy it renews, each subject moved to its own item's rows; a quote a handler approved gets
 * theirs. Then the loading. Before version 1, which records it.
 */
export async function carryApprovals(
  tx: Tx,
  input: { policyId: string; quoteItemId: string; renewalOfPolicyId: string | null; now: Date },
): Promise<void> {
  const { policyId, quoteItemId, renewalOfPolicyId, now } = input;
  if (renewalOfPolicyId) {
    const live = await liveApprovals(tx, renewalOfPolicyId);
    if (live.length === 0) return;
    const [old] = await tx
      .select({ quoteItemId: policies.quoteItemId })
      .from(policies)
      .where(eq(policies.id, renewalOfPolicyId));
    const before = await driverIdsOf(tx, old!.quoteItemId);
    const after = await driverIdsOf(tx, quoteItemId);
    for (const a of live) {
      let moved: NewApproval | null;
      if (a.subject === "driver") {
        const driverId = after[before.indexOf(a.driverId ?? "")];
        moved = driverId ? { ...pick(a), subjectKey: driverId, driverId } : null;
      } else if (a.subject === "vehicle") {
        moved = pick(a);
      } else {
        moved = { ...pick(a), subjectKey: quoteItemId };
      }
      if (!moved) continue;
      await insertApprovals(tx, policyId, [moved], {
        decisionId: a.underwritingDecisionId,
        loadingPercent: a.loadingPercent,
        sourceChangeId: null,
        liveFrom: now,
        createdAt: a.createdAt,
      });
    }
  } else {
    const bought = await boughtItemApprovals(tx, quoteItemId);
    if (!bought || bought.approvals.length === 0) return;
    await insertApprovals(tx, policyId, bought.approvals, {
      decisionId: bought.decisionId,
      loadingPercent: bought.loadingPercent,
      sourceChangeId: null,
      liveFrom: now,
    });
  }
  await syncLoading(tx, policyId);
}

const pick = (a: NewApproval): NewApproval => ({
  reasonCode: a.reasonCode,
  subject: a.subject,
  subjectKey: a.subjectKey,
  driverId: a.driverId,
  approvedFigure: a.approvedFigure,
});

/**
 * Policies bought before 6.11b from a quote a handler approved get that approval (decision 16b).
 * Safe to run again: a policy with any approval row is skipped. Returns how many it wrote.
 */
export async function backfillApprovals(db: Db, now: Date = new Date()): Promise<number> {
  const rows = await db
    .select({ policyId: policies.id, quoteItemId: policies.quoteItemId })
    .from(policies)
    .where(
      and(
        isNull(policies.renewalOfPolicyId),
        sql`not exists (select 1 from policy_approvals a where a.policy_id = ${policies.id})`,
        sql`exists (select 1 from underwriting_decisions d
          where d.quote_item_id = ${policies.quoteItemId} and d.decided_by is not null
            and d.outcome = 'quoted')`,
      ),
    );
  let written = 0;
  for (const row of rows) {
    await withTx(db, async (tx) => {
      await carryApprovals(tx, { ...row, renewalOfPolicyId: null, now });
      const [after] = await tx
        .select({ n: count() })
        .from(policyApprovals)
        .where(eq(policyApprovals.policyId, row.policyId));
      if ((after?.n ?? 0) > 0) written++;
    });
  }
  return written;
}
