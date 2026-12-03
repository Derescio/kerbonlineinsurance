import type { ReviewRejectReason, ReviewStatus, ReviewTag } from "#/server/db/schema/values";

// What the staff console and the review queue receive (6.8). Types and copy only, so the shared
// UI can import them without pulling in a server module.

export const REVIEW_CHANGED = "This review changed while you were looking. Reload to see it.";

export interface ModerationReview {
  id: string;
  rating: number;
  tags: ReviewTag[];
  title: string;
  body: string;
  status: ReviewStatus;
  reason: ReviewRejectReason | null;
  /** "Jane C." */
  shownAs: string;
  product: "car" | "home";
  reference: string;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  moderatedAt: Date | null;
  photos: { id: string; thumbUrl: string | null }[];
}

/** Where the next page starts: the sort time, truncated to milliseconds, and the id */
export interface ReviewCursor {
  at: string;
  id: string;
}

export interface ReviewPage {
  reviews: ModerationReview[];
  next: ReviewCursor | null;
}

export interface ReviewCounts {
  pending: number;
  published: number;
  rejected: number;
}

export interface StaffConsoleData {
  displayName: string;
  initials: string;
  roleLabel: string;
  /** One entry per built tool; null when the person may not use it */
  nav: { reviews: { pending: number } | null };
}
