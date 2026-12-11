import type { ReviewStatus } from "#/server/db/schema/values";

import { longDate } from "#/features/claims/claim-page-model";

import { reasonLabel } from "./schema";

// What the review page and the policy page say about a review (6.7, decisions 3 and 8)

/** How 6.9 shows the reviewer: "Jane C." */
export function shownAs(first: string, last: string): string {
  const initial = last.trim().charAt(0).toUpperCase();
  const name = first.trim();
  return initial ? `${name} ${initial}.` : name;
}

export const GUIDELINES_FALLBACK = "It didn’t meet our review guidelines.";

export interface StatusLine {
  label: string;
  tone: "info" | "success" | "warning";
  detail: string | null;
}

export function reviewStatusLine(review: {
  status: ReviewStatus;
  publishedAt: Date | null;
  moderationReason: string | null;
}): StatusLine {
  if (review.status === "published") {
    const day = review.publishedAt ? ` ${longDate(review.publishedAt)}` : "";
    return { label: `Published${day}`, tone: "success", detail: null };
  }
  if (review.status === "rejected") {
    return {
      label: "Not published",
      tone: "warning",
      detail: reasonLabel(review.moderationReason) ?? GUIDELINES_FALLBACK,
    };
  }
  return { label: "Waiting for checks", tone: "info", detail: null };
}
