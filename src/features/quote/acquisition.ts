import { z } from "zod";

import {
  ACQUISITION_CHANNELS,
  AD_PLATFORMS,
  COMPARISON_SITES,
  PLATFORMS_BY_CHANNEL,
  type AcquisitionChannel,
  type AdPlatform,
  type ComparisonSite,
} from "#/server/db/schema/values";

// Where a visit came from (6.14, decisions 1–4): sorted once per visit in the browser from the
// landing URL's UTM tags, ad click ids and the referrer's host. Only the result leaves the browser;
// the URL, the referrer and the click ids are never sent or stored. Pure, so the server checks the
// same rules and the tests run without a browser.

export interface Acquisition {
  channel: AcquisitionChannel;
  platform: AdPlatform | null;
  campaign: string | null;
}

export const DIRECT: Acquisition = Object.freeze({
  channel: "direct",
  platform: null,
  campaign: null,
});

/** 6.12's campaign rule, so a quote's campaign joins marketing_spend.campaign */
const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

type PaidChannel = keyof typeof PLATFORMS_BY_CHANNEL;
const isPaid = (channel: string): channel is PaidChannel =>
  Object.hasOwn(PLATFORMS_BY_CHANNEL, channel);

export const COMPARISON_SITE_HOSTS: Readonly<Record<ComparisonSite, string>> = {
  comparethemarket: "comparethemarket.com",
  gocompare: "gocompare.com",
  moneysupermarket: "moneysupermarket.com",
  confused: "confused.com",
};

const SITE_ALIASES: Readonly<Record<string, ComparisonSite>> = {
  ...Object.fromEntries(COMPARISON_SITES.map((s) => [s, s])),
  ctm: "comparethemarket",
  "compare-the-market": "comparethemarket",
  "money-supermarket": "moneysupermarket",
  msm: "moneysupermarket",
  "confused-com": "confused",
};

const MEDIUMS: Readonly<Record<string, AcquisitionChannel>> = {
  cpc: "paid_search",
  ppc: "paid_search",
  paid_search: "paid_search",
  paidsearch: "paid_search",
  sem: "paid_search",
  paid_social: "paid_social",
  paidsocial: "paid_social",
  social_paid: "paid_social",
  "social-paid": "paid_social",
  affiliate: "affiliate",
  affiliates: "affiliate",
  partner: "affiliate",
  email: "email",
  "e-mail": "email",
  newsletter: "email",
  comparison: "comparison_site",
  aggregator: "comparison_site",
  pcw: "comparison_site",
};

// fbclid is left out: Facebook adds it to unpaid links too
const CLICK_IDS: readonly (readonly [string, PaidChannel, AdPlatform])[] = [
  ["gclid", "paid_search", "google"],
  ["gbraid", "paid_search", "google"],
  ["wbraid", "paid_search", "google"],
  ["msclkid", "paid_search", "bing"],
  ["ttclid", "paid_social", "tiktok"],
];

const PLATFORM_ALIASES: Readonly<Record<string, string>> = {
  adwords: "google",
  googleads: "google",
  microsoft: "bing",
  microsoftads: "bing",
  facebook: "meta",
  fb: "meta",
  instagram: "meta",
  ig: "meta",
  twitter: "x",
  commission_junction: "cj",
  commissionjunction: "cj",
};

const clean = (value: string | null) => value?.trim().toLowerCase() ?? "";

/** A table's own entry only: `constructor` or `__proto__` in a link must not find Object's */
const lookup = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

function referrerHost(referrer: string): string | null {
  if (!referrer) return null;
  try {
    return new URL(referrer).host.toLowerCase();
  } catch {
    return null;
  }
}

function siteOfHost(host: string): ComparisonSite | null {
  const name = host.replace(/:\d+$/, "");
  for (const site of COMPARISON_SITES) {
    const domain = COMPARISON_SITE_HOSTS[site];
    if (name === domain || name.endsWith(`.${domain}`)) return site;
  }
  return null;
}

function platformFor(channel: PaidChannel, source: string): AdPlatform {
  const name = lookup(PLATFORM_ALIASES, source) ?? source;
  const own: readonly string[] = PLATFORMS_BY_CHANNEL[channel];
  return own.includes(name) ? (name as AdPlatform) : "other";
}

const comparison = (site: ComparisonSite): Acquisition => ({
  channel: "comparison_site",
  platform: null,
  campaign: site,
});

/** Sorts a visit into its channel, platform and campaign (6.14, decision 2: first rule wins). */
export function sortVisit(input: {
  search: string;
  referrer: string;
  ownHost: string;
}): Acquisition {
  const params = new URLSearchParams(input.search);
  const source = clean(params.get("utm_source"));
  const medium = clean(params.get("utm_medium"));
  const campaign = clean(params.get("utm_campaign"));
  const host = referrerHost(input.referrer);
  const external = host !== null && host !== input.ownHost.toLowerCase() ? host : null;
  const refSite = external ? siteOfHost(external) : null;

  const paidOrEmail = (channel: AcquisitionChannel, platform: AdPlatform | null): Acquisition => ({
    channel,
    platform,
    campaign: SLUG.test(campaign) ? campaign : null,
  });

  // 1. A comparison site named as the source
  const sourceSite = lookup(SITE_ALIASES, source);
  if (sourceSite) return comparison(sourceSite);

  // 2. A known medium
  const byMedium = lookup(MEDIUMS, medium);
  if (byMedium === "comparison_site") {
    if (refSite) return comparison(refSite);
  } else if (byMedium) {
    return paidOrEmail(byMedium, isPaid(byMedium) ? platformFor(byMedium, source) : null);
  }

  // 3. An ad click id with no usable UTM
  for (const [param, channel, platform] of CLICK_IDS) {
    if (params.has(param)) return paidOrEmail(channel, platform);
  }

  // 4. The referrer's host; 5. none, or our own
  if (refSite) return comparison(refSite);
  if (external) return { channel: "organic", platform: null, campaign: null };
  return { ...DIRECT };
}

/** The server's check of what the browser sent: the same rules as the quotes table's checks */
export const acquisitionInput = z
  .strictObject({
    channel: z.enum(ACQUISITION_CHANNELS),
    platform: z.enum(AD_PLATFORMS).nullable(),
    campaign: z.string().regex(SLUG).nullable(),
  })
  .superRefine((value, ctx) => {
    const { channel, platform, campaign } = value;
    if (isPaid(channel)) {
      const own: readonly string[] = PLATFORMS_BY_CHANNEL[channel];
      if (platform === null || (platform !== "other" && !own.includes(platform))) {
        ctx.addIssue({ code: "custom", path: ["platform"], message: `Not a ${channel} platform` });
      }
    } else if (platform !== null) {
      ctx.addIssue({ code: "custom", path: ["platform"], message: `${channel} has no platform` });
    }
    if (channel === "comparison_site") {
      if (!(COMPARISON_SITES as readonly (string | null)[]).includes(campaign)) {
        ctx.addIssue({ code: "custom", path: ["campaign"], message: "Not a comparison site" });
      }
    } else if ((channel === "organic" || channel === "direct") && campaign !== null) {
      ctx.addIssue({ code: "custom", path: ["campaign"], message: `${channel} has no campaign` });
    }
  });

const ATTRIBUTION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  ...CLICK_IDS.map(([param]) => param),
];

/**
 * The UTM tags and ad click ids in a raw query string, for a server redirect to carry (final
 * review): `/quote/car?utm_…` with no postcode is sent to `/quote`, and without them the visit
 * would be sorted as direct. Only these keys; nothing else rides along.
 */
export function attributionParams(searchStr: string): Record<string, string> {
  const params = new URLSearchParams(searchStr);
  const kept: Record<string, string> = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = params.get(key);
    if (value !== null) kept[key] = value;
  }
  return kept;
}
