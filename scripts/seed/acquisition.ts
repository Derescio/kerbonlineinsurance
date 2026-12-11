import { DIRECT, type Acquisition } from "#/features/quote/acquisition";
import type {
  AcquisitionChannel,
  AdPlatform,
  ComparisonSite,
  Product,
} from "#/server/db/schema/values";

import type { Rng } from "./random.ts";

// Where each synthetic quote came from (6.14, decisions 13–16). The marketing files
// (scripts/marketing/) read the same campaigns, so spend and quotes join on them.

type Mix = Readonly<Record<AcquisitionChannel, number>>;

/** Shares in percent: a customer's first quote by product, and every later one */
export const CHANNEL_MIX: { new: Readonly<Record<Product, Mix>>; existing: Mix } = {
  new: {
    car: {
      comparison_site: 55,
      paid_search: 12,
      paid_social: 5,
      affiliate: 6,
      email: 0,
      organic: 8,
      direct: 14,
    },
    home: {
      comparison_site: 40,
      paid_search: 15,
      paid_social: 6,
      affiliate: 7,
      email: 0,
      organic: 12,
      direct: 20,
    },
    // None of the four comparison sites sells business cover
    business: {
      comparison_site: 0,
      paid_search: 30,
      paid_social: 10,
      affiliate: 10,
      email: 0,
      organic: 25,
      direct: 25,
    },
  },
  existing: {
    comparison_site: 10,
    paid_search: 5,
    paid_social: 2,
    affiliate: 0,
    email: 45,
    organic: 8,
    direct: 30,
  },
};

export const SITE_SPLIT: readonly (readonly [ComparisonSite, number])[] = [
  ["comparethemarket", 35],
  ["moneysupermarket", 30],
  ["gocompare", 20],
  ["confused", 15],
];

/** buyChance multipliers, capped at MAX_BUY_CHANCE */
export const CONVERSION: Readonly<Record<AcquisitionChannel, number>> = {
  comparison_site: 0.6,
  paid_social: 0.7,
  affiliate: 0.85,
  paid_search: 0.9,
  organic: 1.1,
  direct: 1.5,
  email: 1.7,
};
export const MAX_BUY_CHANCE = 0.9;

export interface Campaign {
  channel: "paid_search" | "paid_social" | "affiliate" | "email";
  platform: AdPlatform | null;
  campaign: string;
  /** null: any product */
  product: Product | null;
}

export const CAMPAIGNS: readonly Campaign[] = [
  { channel: "paid_search", platform: "google", campaign: "car-generic-search", product: "car" },
  { channel: "paid_search", platform: "google", campaign: "car-brand-search", product: "car" },
  { channel: "paid_search", platform: "google", campaign: "home-generic-search", product: "home" },
  { channel: "paid_search", platform: "google", campaign: "business-search", product: "business" },
  { channel: "paid_search", platform: "bing", campaign: "car-generic-search-bing", product: "car" },
  {
    channel: "paid_search",
    platform: "bing",
    campaign: "home-generic-search-bing",
    product: "home",
  },
  { channel: "paid_social", platform: "meta", campaign: "car-new-drivers-video", product: "car" },
  { channel: "paid_social", platform: "meta", campaign: "home-movers-carousel", product: "home" },
  { channel: "paid_social", platform: "tiktok", campaign: "car-young-drivers", product: "car" },
  {
    channel: "paid_social",
    platform: "linkedin",
    campaign: "business-trades-lead",
    product: "business",
  },
  { channel: "affiliate", platform: "awin", campaign: "cashback-car", product: "car" },
  { channel: "affiliate", platform: "awin", campaign: "cashback-home", product: "home" },
  { channel: "affiliate", platform: "impact", campaign: "voucher-car", product: "car" },
  { channel: "affiliate", platform: "impact", campaign: "business-partners", product: "business" },
  { channel: "email", platform: null, campaign: "cross-sell-home", product: "home" },
  { channel: "email", platform: null, campaign: "cross-sell-car", product: "car" },
  { channel: "email", platform: null, campaign: "monthly-newsletter", product: null },
];

/**
 * A quote's channel, platform and campaign. `product` is the quote's first item's (a car-and-home
 * quote uses car's row); `existing` is any quote after the customer's first.
 */
export function drawAcquisition(rng: Rng, product: Product, existing: boolean): Acquisition {
  const mix = existing ? CHANNEL_MIX.existing : CHANNEL_MIX.new[product];
  const weights = (Object.entries(mix) as [AcquisitionChannel, number][]).map(
    ([channel, weight]) =>
      [channel, channel === "comparison_site" && product === "business" ? 0 : weight] as const,
  );
  const channel = rng.weighted(weights);
  if (channel === "organic" || channel === "direct") {
    return { ...DIRECT, channel };
  }
  if (channel === "comparison_site") {
    const site = rng.weighted(SITE_SPLIT);
    return { channel, platform: null, campaign: site };
  }
  const options = CAMPAIGNS.filter(
    (c) => c.channel === channel && (c.product === null || c.product === product),
  );
  const pick = rng.pick(options);
  return { channel, platform: pick.platform, campaign: pick.campaign };
}
