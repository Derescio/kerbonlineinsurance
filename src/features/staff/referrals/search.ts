import { z } from "zod";

import {
  REFERRAL_PRODUCT_FILTERS,
  REFERRAL_STATUS_FILTERS,
  REFERRAL_TYPE_FILTERS,
  type ReferralProductFilter,
  type ReferralStatusFilter,
  type ReferralTypeFilter,
} from "./types";

// The referral queue's filters, as the URL holds them (6.11, decision 3)

export const referralQueueSearch = z.object({
  status: z.enum(REFERRAL_STATUS_FILTERS).catch("waiting").default("waiting"),
  product: z.enum(REFERRAL_PRODUCT_FILTERS).catch("all").default("all"),
  /** A customer's name or a quote reference (preview check, 7 Dec 2026) */
  q: z.string().trim().max(80).catch("").default(""),
  /** New quotes, policy changes or both (6.11b, decision 6) */
  type: z.enum(REFERRAL_TYPE_FILTERS).catch("all").default("all"),
});

export function referralsHref(
  status: ReferralStatusFilter,
  product: ReferralProductFilter,
  q = "",
  type: ReferralTypeFilter = "all",
): string {
  const params = new URLSearchParams();
  if (status !== "waiting") params.set("status", status);
  if (product !== "all") params.set("product", product);
  if (type !== "all") params.set("type", type);
  if (q) params.set("q", q);
  const query = params.toString();
  return query ? `/staff/referrals?${query}` : "/staff/referrals";
}

export const referralHref = (reference: string, product: string) =>
  `/staff/referrals/${reference}/${product}`;

/** A referred policy change's page (6.11b, decision 7) */
export const changeReferralHref = (changeId: string) => `/staff/referrals/change/${changeId}`;

export const TYPE_LABELS: Record<ReferralTypeFilter, string> = {
  all: "All types",
  quote: "New quotes",
  change: "Policy changes",
};

export const STATUS_LABELS: Record<ReferralStatusFilter, string> = {
  waiting: "Waiting",
  approved: "Approved",
  declined: "Declined",
};

export const PRODUCT_LABELS: Record<ReferralProductFilter, string> = {
  all: "All products",
  car: "Car",
  home: "Home",
  business: "Business",
};

export const productName = (product: string) =>
  PRODUCT_LABELS[product as ReferralProductFilter] ?? product;
