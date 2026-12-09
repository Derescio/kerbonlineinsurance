import { annualSettlement, instalmentChange, priceLine } from "#/features/policy-changes/money";
import type { HomeChange } from "#/features/policy-changes/request";
import {
  priceQuote,
  withSingleItemSaving,
  type QuoteItemRequest,
} from "#/features/rating/price-quote";
import { Tables } from "#/features/rating/tables";
import type { PricedAddon } from "#/features/rating/types";
import {
  acceptedHit,
  loadingOf,
  stillApplies,
  vehicleKey,
  type ApprovalSubjects,
  type NewApproval,
} from "#/server/data/policy-approval-rows";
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
  | {
      outcome: "referred" | "declined";
      reasonCode: ReasonCode | null;
      /** Which price stopped it: the policy as it stands, or with the change (6.11b, decision 1) */
      side: "before" | "after";
    };

/**
 * What an underwriter has accepted, for one side of the comparison (6.11b, decisions 10 and 15).
 * `pending` are a handler's approvals on the change being confirmed, with its loading: they price
 * the after side only.
 */
export interface Underwriting {
  pending: NewApproval[];
  loadingPercent: number;
}

/** The policy's subjects as they'd stand with the change: what an approval must still be on */
function subjectsAfter(
  stored: StoredPolicy,
  driverIds: string[] | undefined,
  change?: ResolvedChange,
): ApprovalSubjects {
  if (stored.product === "car") {
    const vehicle =
      change?.kind === "car_replaced"
        ? { registration: change.registration, catalogueVariantId: change.car.id }
        : stored.vehicle;
    return { vehicleKey: vehicleKey(vehicle), driverIds, policyKey: stored.policy.quoteItemId };
  }
  return { propertyId: stored.policy.quoteItemId, policyKey: stored.policy.quoteItemId };
}

/** The policy's subjects once the change applies: what applying clears approvals against */
export function subjectsWith(
  stored: StoredPolicy,
  today: string,
  change?: ResolvedChange,
): ApprovalSubjects {
  const driverIds =
    stored.product === "car" ? carInputsFromPolicy(stored, today, change).driverIds : undefined;
  return subjectsAfter(stored, driverIds, change);
}

/**
 * The policy as a priceQuote item, with the change applied when there is one (6.3e renews from
 * it). It carries the policy's live approvals that still apply and their loading; with
 * `underwriting`, the handler's pending approvals and loading too (6.11b, decision 15).
 */
export function itemRequest(
  stored: StoredPolicy,
  tables: RatingTables,
  today: string,
  change?: ResolvedChange,
  underwriting?: Underwriting,
): {
  request: QuoteItemRequest;
  coverLevel: CoverLevel;
  addons: string[];
  subjects: ApprovalSubjects;
} {
  let base: { product: "car" | "home"; inputs: unknown; coverLevel: CoverLevel; addons: string[] };
  let subjects: ApprovalSubjects;
  if (stored.product === "car") {
    const built = carInputsFromPolicy(stored, today, change);
    base = { product: "car", ...built };
    subjects = subjectsAfter(stored, built.driverIds, change);
  } else {
    // A home takes a cover change's level and add-ons, and its own changes into its inputs
    const cover = change?.kind === "cover" ? change : null;
    const own =
      change?.kind === "home_contents" || change?.kind === "home_security"
        ? (change as HomeChange)
        : undefined;
    base = {
      product: "home",
      inputs: homeInputsFromPolicy(stored, own),
      coverLevel: cover?.coverLevel ?? stored.coverLevel,
      addons: cover?.addons ?? stored.addons,
    };
    subjects = subjectsAfter(stored, undefined, change);
  }
  // The approvals still on the policy with the change, newest loading among them; a handler's
  // pending approval brings its own loading, which replaces the policy's (decision 14)
  const surviving = stored.approvals.filter((a) => stillApplies(a, subjects));
  const all: NewApproval[] = [...surviving, ...(underwriting?.pending ?? [])];
  const approvals = all
    .map((a) => acceptedHit(a, subjects))
    .filter((a): a is NonNullable<typeof a> => a !== null);
  // Only an approval brings a loading: with none pending, the policy's own stands
  const loading =
    underwriting && underwriting.pending.length > 0
      ? underwriting.loadingPercent
      : loadingOf(surviving);
  return {
    request: {
      product: base.product,
      inputs: base.inputs,
      tables,
      coverLevel: base.coverLevel,
      addons: base.addons,
      ...(approvals.length > 0 ? { approvals } : {}),
      ...(loading !== null ? { loadingPercent: loading } : {}),
    } as QuoteItemRequest,
    coverLevel: base.coverLevel,
    addons: base.addons,
    subjects,
  };
}

function priceSide(
  stored: StoredPolicy,
  tables: RatingTables,
  today: string,
  change?: ResolvedChange,
  underwriting?: Underwriting,
): Side {
  const { request, coverLevel, addons } = itemRequest(stored, tables, today, change, underwriting);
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
  underwriting?: Underwriting,
): Side {
  if (change.kind !== "car_replaced") return priceSide(stored, tables, today, change, underwriting);
  try {
    return priceSide(stored, tables, today, change, underwriting);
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
  underwriting?: Underwriting,
): PricedChange {
  const before = priceSide(stored, tables, today);
  if (before.outcome !== "quoted") return { ...before, side: "before" };
  const after = priceNewSide(stored, tables, today, change, underwriting);
  if (after.outcome !== "quoted") return { ...after, side: "after" };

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
