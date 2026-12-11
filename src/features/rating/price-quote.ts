import type { CoverLevel, Product, ReasonCode } from "#/server/db/schema/values";

import {
  businessHits,
  carHits,
  coverAreaEligibility,
  homeHits,
  type Eligibility,
  type Hit,
} from "./eligibility";
import { ipt } from "./money";
import { priceOptions, rateBusiness, rateCar, rateHome } from "./rate";
import { Tables } from "./tables";
import type {
  PricedAddon,
  PricedFactor,
  PricedOption,
  Rated,
  RatingData,
  RatingInputs,
} from "./types";

// priceQuote() (5.4): every item on a quote, rated by its own version's tables, checked for
// eligibility, then the bundle discount and IPT. Totals come from quoted items only, and every
// line is rounded once, so the breakdown sums to the total exactly (spec decisions 6 and 7).

export type QuoteItemRequest = RatingInputs & {
  tables: RatingData;
  coverLevel: CoverLevel;
  /** The add-ons chosen; any not offered to this risk are ignored */
  addons: string[];
  /** A handler's surcharge on the premium, whole percent 0–100 (6.11, decision 12) */
  loadingPercent?: number;
  /** A handler approved the referral: eligibility and the maximum premium are skipped (6.11) */
  underwriterApproved?: boolean;
  /** Referral rules a handler accepted on this risk (6.11b, decisions 14 and 15) */
  approvals?: AcceptedHit[];
};

/**
 * A referral rule an underwriter accepted: the same rule on the same driver (null for the car or
 * the home itself), up to `maxFigure` (null: any figure). Declines are never accepted.
 */
export interface AcceptedHit {
  reason: ReasonCode;
  driver: "main" | number | null;
  maxFigure: number | null;
}

function accepted(hit: Hit, approvals: AcceptedHit[]): boolean {
  return (
    hit.outcome === "referred" &&
    approvals.some(
      (a) =>
        a.reason === hit.reason &&
        a.driver === hit.driver &&
        (a.maxFigure === null || (hit.figure !== null && hit.figure <= a.maxFigure)),
    )
  );
}

export interface SelectedPrice {
  coverLevel: CoverLevel;
  premiumPence: number;
  addonsPence: number;
  discountPence: number;
  iptPence: number;
  feePence: number;
  totalPence: number;
}

export interface PricedItem {
  product: Product;
  ratingVersionId: string | null;
  outcome: "quoted" | "referred" | "declined";
  reasonCode: ReasonCode | null;
  driver: "main" | number | null;
  /** The cover level and add-ons asked for, kept for a referred item that a handler approves */
  coverLevel: CoverLevel;
  chosenAddons: string[];
  /** What it was priced from: saveQuote checks the saved details against it */
  inputs: RatingInputs["inputs"];
  factors: PricedFactor[];
  options: PricedOption[];
  addons: PricedAddon[];
  /** The chosen cover's money; null unless the item is quoted */
  selected: SelectedPrice | null;
}

export interface PricedQuote {
  items: PricedItem[];
  /** Selected premiums and add-ons, before the discount */
  subtotalPence: number;
  bundleDiscountPence: number;
  feesPence: number;
  iptPence: number;
  totalPence: number;
  monthlyCreditChargeRate: number;
}

/** The discount on the combined premiums, shared in proportion; the largest takes what's left */
export function splitBundleDiscount(
  premiums: readonly { product: Product; premiumPence: number }[],
  rate: number,
): Map<Product, number> {
  const sum = premiums.reduce((total, p) => total + p.premiumPence, 0);
  const discount = Math.round(sum * rate);
  if (discount === 0) return new Map(premiums.map((p) => [p.product, 0]));
  const largest = premiums.reduce((a, b) => (b.premiumPence > a.premiumPence ? b : a));
  const shares = new Map<Product, number>();
  let given = 0;
  for (const p of premiums) {
    if (p === largest) continue;
    const share = Math.round((discount * p.premiumPence) / sum);
    shares.set(p.product, share);
    given += share;
  }
  shares.set(largest.product, discount - given);
  return shares;
}

/** One quoted item's money before the bundle */
export interface TotalsLine {
  product: Product;
  premiumPence: number;
  addonsPence: number;
  iptRate: number;
  feePence: number;
  bundleRate: number;
}

export interface QuoteTotals {
  lines: Map<Product, Omit<SelectedPrice, "coverLevel">>;
  subtotalPence: number;
  bundleDiscountPence: number;
  feesPence: number;
  iptPence: number;
  totalPence: number;
}

/**
 * A quote's money from its quoted items: the car + home bundle, then IPT on each item after its
 * share, each line rounded once. The seed re-totals with it after a referral is decided.
 *
 * `singleItemRate` is the multi-policy saving (6.1b): 8% of one item's selected-tier premium
 * while the customer holds the other product. A quote that already has both products keeps
 * today's split and ignores it.
 */
export function quoteTotals(lines: readonly TotalsLine[], singleItemRate?: number): QuoteTotals {
  const car = lines.find((l) => l.product === "car");
  const home = lines.find((l) => l.product === "home");
  // One rate for a bundle: versions that disagree are a config error, not a choice
  if (car && home && car.bundleRate !== home.bundleRate) {
    throw new Error("priceQuote: bundle_discount_rate differs between car and home");
  }
  const only = lines.length === 1 ? lines[0] : undefined;
  const shares =
    car && home
      ? splitBundleDiscount([car, home], car.bundleRate)
      : only && singleItemRate
        ? splitBundleDiscount(
            [{ product: only.product, premiumPence: only.premiumPence }],
            singleItemRate,
          )
        : new Map<Product, number>();

  const totals: QuoteTotals = {
    lines: new Map(),
    subtotalPence: 0,
    bundleDiscountPence: 0,
    feesPence: 0,
    iptPence: 0,
    totalPence: 0,
  };
  for (const l of lines) {
    const discountPence = shares.get(l.product) ?? 0;
    const iptPence = ipt(l.premiumPence - discountPence + l.addonsPence, l.iptRate);
    const totalPence = l.premiumPence - discountPence + l.addonsPence + iptPence + l.feePence;
    totals.lines.set(l.product, {
      premiumPence: l.premiumPence,
      addonsPence: l.addonsPence,
      discountPence,
      iptPence,
      feePence: l.feePence,
      totalPence,
    });
    totals.subtotalPence += l.premiumPence + l.addonsPence;
    totals.bundleDiscountPence += discountPence;
    totals.feesPence += l.feePence;
    totals.iptPence += iptPence;
    totals.totalPence += totalPence;
  }
  return totals;
}

/**
 * The multi-policy saving on a one-item quote (6.1b). A quote with two quoted items is
 * unchanged: that saving is the same-quote split, not this one as well.
 */
export function withSingleItemSaving(
  priced: PricedQuote,
  rate: number,
  iptRate: number,
): PricedQuote {
  const quoted = priced.items.filter((item) => item.outcome === "quoted" && item.selected);
  if (quoted.length !== 1) return priced;
  const item = quoted[0]!;
  const selected = item.selected!;
  const totals = quoteTotals(
    [
      {
        product: item.product,
        premiumPence: selected.premiumPence,
        addonsPence: selected.addonsPence,
        iptRate,
        feePence: selected.feePence,
        bundleRate: rate,
      },
    ],
    rate,
  );
  const line = totals.lines.get(item.product)!;
  return {
    ...priced,
    subtotalPence: totals.subtotalPence,
    bundleDiscountPence: totals.bundleDiscountPence,
    feesPence: totals.feesPence,
    iptPence: totals.iptPence,
    totalPence: totals.totalPence,
    items: priced.items.map((current) =>
      current.product === item.product && current.selected
        ? {
            ...current,
            selected: {
              ...current.selected,
              discountPence: line.discountPence,
              iptPence: line.iptPence,
              totalPence: line.totalPence,
            },
          }
        : current,
    ),
  };
}

interface Draft {
  request: QuoteItemRequest;
  tables: Tables;
  item: PricedItem;
  option: PricedOption | undefined;
  addons: PricedAddon[];
}

function rate(t: Tables, r: RatingInputs): Rated {
  switch (r.product) {
    case "car":
      return rateCar(t, r.inputs);
    case "home":
      return rateHome(t, r.inputs);
    case "business":
      return rateBusiness(t, r.inputs);
  }
}

/** Every rule the risk trips (6.11b, decision 9) */
export function ratingHits(t: Tables, r: RatingInputs): Hit[] {
  switch (r.product) {
    case "car":
      return carHits(t, r.inputs);
    case "home":
      return homeHits(t, r.inputs);
    case "business":
      return businessHits(t, r.inputs);
  }
}

/** The first rule that stands once the accepted ones are set aside; declines always stand */
function eligibility(t: Tables, r: QuoteItemRequest): Eligibility {
  const hit = ratingHits(t, r).find((h) => !accepted(h, r.approvals ?? []));
  return hit ? { outcome: hit.outcome, reason: hit.reason, driver: hit.driver } : null;
}

/**
 * Every number in the inputs is finite and 0 or more. Some never pass through a band (a car's value,
 * a rebuild cost, a head count), so NaN would otherwise price as NaN and slip past every rule.
 */
function checkInputs(product: string, value: unknown, path = ""): void {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${product}: ${path} must be a finite number of 0 or more`);
    }
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      checkInputs(
        product,
        child,
        Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key,
      );
    }
  }
}

/**
 * A handler's loading (6.11, decision 12): one more factor on the unrounded base, so each tier is
 * still rounded once and the minimum premium applies after it. Add-ons don't carry it.
 */
function withLoading(rated: Rated, loadingPercent: number | undefined): Rated {
  if (loadingPercent === undefined) return rated;
  if (!Number.isInteger(loadingPercent) || loadingPercent < 0 || loadingPercent > 100) {
    throw new Error(`priceQuote: loading ${loadingPercent} must be a whole number from 0 to 100`);
  }
  if (loadingPercent === 0) return rated;
  const multiplier = 1 + loadingPercent / 100;
  return {
    ...rated,
    base: rated.base * multiplier,
    factors: [
      ...rated.factors,
      { factor: "underwriter_loading", inputValue: `+${loadingPercent}%`, multiplier },
    ],
  };
}

function draft(request: QuoteItemRequest): Draft {
  checkInputs(request.product, request.inputs);
  const t = new Tables(request.tables);
  const base = {
    product: request.product,
    coverLevel: request.coverLevel,
    chosenAddons: request.addons,
    inputs: request.inputs,
    ratingVersionId: request.tables.id ?? null,
    selected: null,
  };
  // An area outside the UK market has no lookup rows, so it's declined before rating
  const area = coverAreaEligibility(request.inputs.postcodeArea);
  if (area) {
    return {
      request,
      tables: t,
      option: undefined,
      addons: [],
      item: {
        ...base,
        outcome: area.outcome,
        reasonCode: area.reason,
        driver: area.driver,
        factors: [],
        options: [],
        addons: [],
      },
    };
  }

  const rated = withLoading(rate(t, request), request.loadingPercent);
  const options = priceOptions(t, rated);
  const option = options.find((o) => o.coverLevel === request.coverLevel)!;
  // A person decided the referral, so only the cover-area decline above still stands
  let result = request.underwriterApproved ? null : eligibility(t, request);
  if (
    !result &&
    !request.underwriterApproved &&
    option.annualPremiumPence > t.param("max_premium_pence") &&
    // An approved premium maximum covers the premium the handler saw, no more (6.11b)
    !(request.approvals ?? []).some(
      (a) =>
        a.reason === "premium_above_max" &&
        (a.maxFigure === null || option.annualPremiumPence <= a.maxFigure),
    )
  ) {
    result = { outcome: "referred", reason: "premium_above_max", driver: null };
  }
  return {
    request,
    tables: t,
    option,
    addons: rated.addons.filter((a) => request.addons.includes(a.addon)),
    item: {
      ...base,
      outcome: result?.outcome ?? "quoted",
      reasonCode: result?.reason ?? null,
      driver: result?.driver ?? null,
      factors: rated.factors,
      options,
      addons: rated.addons,
    },
  };
}

export function priceQuote(requests: readonly QuoteItemRequest[]): PricedQuote {
  const seen = new Set<Product>();
  for (const r of requests) {
    if (seen.has(r.product)) throw new Error(`priceQuote: two ${r.product} items`);
    seen.add(r.product);
  }

  const drafts = requests.map(draft);
  const quoted = drafts.filter((d) => d.item.outcome === "quoted");
  const totals = quoteTotals(
    quoted.map((d) => ({
      product: d.item.product,
      premiumPence: d.option!.annualPremiumPence,
      addonsPence: d.addons.reduce((sum, a) => sum + a.annualPricePence, 0),
      iptRate: d.tables.param("ipt_rate"),
      feePence: d.tables.param("fee_pence"),
      bundleRate: d.tables.param("bundle_discount_rate"),
    })),
  );
  for (const d of quoted) {
    d.item.selected = { coverLevel: d.request.coverLevel, ...totals.lines.get(d.item.product)! };
  }
  const { lines: _lines, ...sums } = totals;

  return {
    items: drafts.map((d) => d.item),
    ...sums,
    // The first item's rate; every v1 has 0.10
    monthlyCreditChargeRate: drafts[0]?.tables.param("monthly_credit_charge_rate") ?? 0,
  };
}
