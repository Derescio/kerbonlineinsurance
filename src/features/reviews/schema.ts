import { z } from "zod";

import { reviewTags, type ReviewRejectReason, type ReviewTag } from "#/server/db/schema/values";

// A review's fields (6.7, decisions 3 and 4). Shared by the form and the server's writes. Lengths
// are measured after trimming; the text is kept as typed, line breaks and all, and only ever shown
// as plain text.

export const TITLE_MIN = 3;
export const TITLE_MAX = 80;
export const BODY_MIN = 20;
export const BODY_MAX = 2000;

export const RATING_REQUIRED = "Choose a star rating.";
export const TITLE_SHORT = "Add a title of at least 3 characters.";
export const TITLE_LONG = "Keep the title to 80 characters.";
export const BODY_SHORT = "Write at least 20 characters.";
export const BODY_LONG = "Keep your review to 2,000 characters.";
export const ALREADY_REVIEWED = "You've already reviewed this policy.";
export const REVIEW_LIMITED = "You've sent a lot of reviews. Try again later.";

export const REVIEW_TAG_LABELS: Record<ReviewTag, string> = {
  price: "Price",
  buying_online: "Buying online",
  customer_service: "Customer service",
  making_changes: "Making changes",
  claims: "Claims",
  renewal: "Renewal",
};

/** What staff choose and the customer reads when a review isn't published (6.8, decision 6) */
export const REVIEW_REJECT_REASON_LABELS: Record<ReviewRejectReason, string> = {
  personal_details: "Contains personal details",
  offensive: "Offensive language",
  not_about_kerb: "Not about Kerb insurance",
  advertising: "Advertising or spam",
  unsuitable_photo: "A photo isn’t suitable",
};

/** A stored reason's label; null for none, or for a code this build doesn't know */
export function reasonLabel(code: string | null): string | null {
  if (code === null || !Object.hasOwn(REVIEW_REJECT_REASON_LABELS, code)) return null;
  return REVIEW_REJECT_REASON_LABELS[code as ReviewRejectReason];
}

export const RATING_WORDS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: "Poor",
  2: "Fair",
  3: "Good",
  4: "Very good",
  5: "Excellent",
};

const tags = z
  .array(z.enum(reviewTags))
  .max(reviewTags.length)
  .refine((list) => new Set(list).size === list.length, { message: "Choose each topic once." })
  // Stored in the list's order, whatever order they were ticked in
  .transform((list) => reviewTags.filter((tag) => list.includes(tag)));

export const reviewFields = z.object({
  rating: z
    .number({ error: RATING_REQUIRED })
    .int(RATING_REQUIRED)
    .min(1, RATING_REQUIRED)
    .max(5, RATING_REQUIRED),
  tags,
  title: z.string().trim().min(TITLE_MIN, TITLE_SHORT).max(TITLE_MAX, TITLE_LONG),
  body: z.string().trim().min(BODY_MIN, BODY_SHORT).max(BODY_MAX, BODY_LONG),
});

export type ReviewFieldsInput = z.input<typeof reviewFields>;
export type ReviewFields = z.output<typeof reviewFields>;
