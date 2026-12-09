import { annualSettlement, instalmentChange, priceLine } from "#/features/policy-changes/money";
import type { HomeChange } from "#/features/policy-changes/request";
import {
  priceQuote,
  withSingleItemSaving,
  type QuoteItemRequest,
} from "#/features/rating/price-quote";
import { Tables } from "#/features/rating/tables";
import type { PricedAddon } from "#/features/rating/types";
import type { StoredPolicy } from "#/server/data/policy-change-rows";
import type { RatingTables } from "#/server/data/reference";
import { coverLevels, type CoverLevel, type ReasonCode } from "#/server/db/schema/values";

import { carInputsFromPolicy, homeInputsFromPolicy } from "./inputs";
import type { ResolvedChange } from "./resolve";

// What a change costs (6.3b, decisions 4 and 5). The policy is priced twice today on the rating
// version it was bought on, as it stands and with the change, each with the policy's saving at the
// version's rate; only the difference is charged, for the part of the year that's left.

/** One side of the comparison: the policy's money for a year, car or home */
export interface ItemPrice {
  coverLevel: CoverLevel;
  premiumPence: number;
  discountPence: number;
  addons: PricedAddon[];
  addonsPence: number;
  iptPence: number;
  feePence: number;
  /** Everything for the year: premium less saving, add-ons, IPT and fee */
  totalPence: number;
  /** premium − saving + add-ons: what policies.annual_premium_pence holds */
  annualPence: number;
  compulsoryExcessPence: number;
}

type Side =
  | { outcome: "quoted"; price: ItemPrice }
  | { outcome: "referred" | "declined"; reasonCode: ReasonCode | null };

export type PricedChange =
  | {
      outcome: "quoted";
      before: ItemPrice;
      after: ItemPrice;
      oldAnnualPence: number;
      newAnnualPence: number;
      /** after.totalPence − before.totalPence: the year's difference with IPT */
      diffPence: number;
      settlement: "charge" | "refund" | "instalments" | "none";
      /** The top-up or refund (annual), or the change to each remaining instalment (monthly) */
      amountPence: number;
      priceLine: string;
    }
  | { outcome: "referred" | "declined"; reasonCode: ReasonCode | null };

/** The policy as a priceQuote item, with the change applied when there is one (6.3e renews from it) */
export function itemRequest(
  stored: StoredPolicy,
  tables: RatingTables,
  today: string,
  change?: ResolvedChange,
): { request: QuoteItemRequest; coverLevel: CoverLevel; addons: string[] } {
  if (stored.product === "car") {
    const { inputs, coverLevel, addons } = carInputsFromPolicy(stored, today, change);
    return {
      request: { product: "car", inputs, tables, coverLevel, addons } as QuoteItemRequest,
      coverLevel,
      addons,
    };
  }
  // A home takes a cover change's level and add-ons, and its own changes into its inputs
  const cover = change?.kind === "cover" ? change : null;
  const coverLevel = cover?.coverLevel ?? stored.coverLevel;
  const addons = cover?.addons ?? stored.addons;
  const own =
    change?.kind === "home_contents" || change?.kind === "home_security"
      ? (change as HomeChange)
      : undefined;
  const inputs = homeInputsFromPolicy(stored, own);
  return {
    request: { product: "home", inputs, tables, coverLevel, addons } as QuoteItemRequest,
    coverLevel,
    addons,
  };
}

function priceSide(
  stored: StoredPolicy,
  tables: RatingTables,
  today: string,
  change?: ResolvedChange,
): Side {
  const { request, coverLevel, addons } = itemRequest(stored, tables, today, change);
  const t = new Tables(tables);
  let priced = priceQuote([request]);
  // The policy's saving, at the version's rate, whichever kind it had (bundle or multi-policy)
  if (stored.quote.bundleDiscountPence > 0) {
    priced = withSingleItemSaving(priced, t.param("bundle_discount_rate"), t.param("ipt_rate"));
  }
  const item = priced.items[0]!;
  if (item.outcome !== "quoted" || !item.selected) {
    return {
      outcome: item.outcome === "declined" ? "declined" : "referred",
      reasonCode: item.reasonCode,
    };
  }
  const s = item.selected;
  const chosen = item.addons.filter((a) => addons.includes(a.addon));
  return {
    outcome: "quoted",
    price: {
      coverLevel,
      premiumPence: s.premiumPence,
      discountPence: s.discountPence,
      addons: chosen,
      addonsPence: s.addonsPence,
      iptPence: s.iptPence,
      feePence: s.feePence,
      totalPence: s.totalPence,
      annualPence: s.premiumPence - s.discountPence + s.addonsPence,
      compulsoryExcessPence: item.options.find((o) => o.coverLevel === coverLevel)!
        .compulsoryExcessPence,
    },
  };
}

/**
 * The policy priced with the change. A new car the policy's rating version has no band for (a fuel
 * or group its tables never priced) can't be changed online, rather than failing (6.3c, decision 3).
 */
function priceNewSide(
  stored: StoredPolicy,
  tables: RatingTables,
  today: string,
  change: ResolvedChange,
): Side {
  if (change.kind !== "car_replaced") return priceSide(stored, tables, today, change);
  try {
    return priceSide(stored, tables, today, change);
  } catch (error) {
    if (error instanceof Error && /has no band/.test(error.message)) {
      return { outcome: "referred", reasonCode: "vehicle_not_rated" };
    }
    throw error;
  }
}

export function priceChange(
  stored: StoredPolicy,
  change: ResolvedChange,
  tables: RatingTables,
  today: string,
): PricedChange {
  const before = priceSide(stored, tables, today);
  if (before.outcome !== "quoted") return before;
  const after = priceNewSide(stored, tables, today, change);
  if (after.outcome !== "quoted") return after;

  const { policy } = stored;
  const diffPence = after.price.totalPence - before.price.totalPence;
  const oldAnnualPence = policy.annualPremiumPence;
  const newAnnualPence = Math.max(
    1,
    oldAnnualPence + after.price.annualPence - before.price.annualPence,
  );
  const base = {
    outcome: "quoted" as const,
    before: before.price,
    after: after.price,
    oldAnnualPence,
    newAnnualPence,
    diffPence,
  };

  if (stored.quote.paymentPlan === "monthly") {
    const each = instalmentChange(
      diffPence,
      today,
      policy.startsOn,
      policy.endsOn,
      new Tables(tables).param("monthly_credit_charge_rate"),
      stored.scheduledInstalments,
    );
    return {
      ...base,
      settlement: each === 0 ? "none" : "instalments",
      amountPence: each,
      priceLine: priceLine("monthly", Math.abs(each), each > 0 ? "up" : each < 0 ? "down" : "same"),
    };
  }
  const settled = annualSettlement(diffPence, today, policy.startsOn, policy.endsOn);
  return {
    ...base,
    settlement: settled.kind,
    amountPence: settled.pence,
    priceLine: priceLine(
      "annual",
      settled.pence,
      settled.kind === "charge" ? "up" : settled.kind === "refund" ? "down" : "same",
    ),
  };
}

/**
 * The policy's own money for a year today, with IPT, as a change's "before" prices it (6.3d,
 * decision 4); null when it no longer prices
 */
export function currentYearPence(
  stored: StoredPolicy,
  tables: RatingTables,
  today: string,
): number | null {
  const side = priceSide(stored, tables, today);
  return side.outcome === "quoted" ? side.price.totalPence : null;
}

/** Each cover level's price line with the same add-ons and excess (the Change cover dialog) */
export function coverLevelLines(
  stored: StoredPolicy,
  change: Extract<ResolvedChange, { kind: "cover" }>,
  tables: RatingTables,
  today: string,
): { coverLevel: CoverLevel; available: boolean; priceLine: string | null }[] {
  return coverLevels.map((coverLevel) => {
    const priced = priceChange(stored, { ...change, coverLevel }, tables, today);
    return priced.outcome === "quoted"
      ? { coverLevel, available: true, priceLine: priced.priceLine }
      : { coverLevel, available: false, priceLine: null };
  });
}

/** The add-ons offered on this policy's car or home, priced for a year */
export function offeredAddons(
  stored: StoredPolicy,
  tables: RatingTables,
  today: string,
): { addon: string; annualPricePence: number }[] {
  const { request } = itemRequest(stored, tables, today);
  const priced = priceQuote([{ ...request, addons: [] } as QuoteItemRequest]);
  return priced.items[0]!.addons.map((a) => ({
    addon: a.addon,
    annualPricePence: a.annualPricePence,
  }));
}
