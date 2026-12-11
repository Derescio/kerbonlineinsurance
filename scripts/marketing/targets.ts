// The marketing files' targets (6.14, decisions 20–23): approximate UK figures. Insurance is the
// dearest search vertical; comparison sites charge a fixed fee per policy sold (FCA GI pricing
// practices study; CMA private motor insurance investigation). Money is in pence.

export const MARKETING_SEED = 6_14_2026;

/** Full weeks inside the seed's window (1 Nov 2025 to 31 Oct 2026), by their Monday, UTC */
export const FIRST_WEEK = "2025-11-03";
export const LAST_WEEK = "2026-10-26";

export type Range = readonly [number, number];
type ByProduct = { car: Range; home: Range; business: Range };

/** Cost per policy by paid channel and product (decision 20) */
export const COST_PER_POLICY: {
  paid_search: ByProduct;
  paid_social: ByProduct;
  affiliate: ByProduct;
} = {
  paid_search: { car: [11_000, 17_000], home: [8_000, 13_000], business: [15_000, 24_000] },
  paid_social: { car: [9_000, 15_000], home: [7_000, 12_000], business: [12_000, 20_000] },
  // Affiliates are paid per sale
  affiliate: { car: [3_500, 5_500], home: [3_000, 5_000], business: [4_500, 7_000] },
};

/** A campaign's own target is drawn from this middle part of its range, so a channel's total lands inside */
export const TARGET_BAND: Range = [0.25, 0.75];

export const COST_PER_CLICK: { paid_search: Range; paid_social: Range } = {
  paid_search: [600, 1_800],
  paid_social: [60, 180],
};

export const CLICK_THROUGH_RATE: { paid_search: Range; paid_social: Range; affiliate: Range } = {
  paid_search: [0.03, 0.08],
  paid_social: [0.008, 0.016],
  affiliate: [0.005, 0.015],
};

/** Affiliate clicks per quote started */
export const AFFILIATE_CLICKS_PER_QUOTE: Range = [3, 6];

/** When a channel and product sold nothing in the window, spend assumes this conversion instead */
export const FALLBACK_CONVERSION = 0.05;

/** ± this share of a week's spend */
export const WEEKLY_NOISE = 0.2;
/** A quiet week still costs this share of the campaign's average week, before the total is scaled */
export const QUIET_WEEK_SHARE = 0.25;

/** Comparison sites (decision 22): one fee per site and product, drawn once */
export const SITE_FEE: { car: Range; home: Range } = { car: [4_500, 6_500], home: [3_500, 5_500] };
/** Quotes started per click-through: some click-throughs never start one */
export const QUOTES_PER_CLICK_THROUGH: Range = [0.85, 0.95];
/** Click-throughs per appearance in the site's results */
export const APPEARANCE_CLICK_RATE: Range = [0.02, 0.05];
/** About one site-week in eight reports a different number of sales, off by 1 to 3 */
export const SALES_MISMATCH_CHANCE = 1 / 8;
export const SALES_MISMATCH: Range = [1, 3];

/** Email (decision 23): each campaign sends every second Tuesday */
export const EMAIL_FIRST_SEND: Readonly<Record<string, string>> = {
  "cross-sell-home": "2025-11-04",
  "cross-sell-car": "2025-11-11",
  "monthly-newsletter": "2025-11-04",
};
export const EMAIL_SEND_EVERY_DAYS = 14;
export const EMAIL = {
  /** Of the customers on the list on the day */
  sent: [0.9, 1] as Range,
  delivered: [0.97, 0.99] as Range,
  opened: [0.25, 0.4] as Range,
  clicked: [0.02, 0.05] as Range,
  unsubscribed: [0.001, 0.003] as Range,
  costPerSend: [2_000, 6_000] as Range,
  /** Pence per email */
  costPerEmail: [0.15, 0.4] as Range,
};
