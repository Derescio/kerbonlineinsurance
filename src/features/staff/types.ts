import type {
  Product,
  ReviewRejectReason,
  ReviewStatus,
  ReviewTag,
} from "#/server/db/schema/values";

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
  product: Product;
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

/** What a decision sends: the review as the admin saw it (6.8, decision 8) */
export interface DecisionInput {
  reviewId: string;
  seenUpdatedAt: string;
  seenPhotoIds: string[];
}

export type RejectInput = DecisionInput & {
  from: "pending" | "published";
  reason: ReviewRejectReason;
};

export type DecisionResult =
  | { ok: true; data: { reviewId: string; status: "published" | "rejected" } }
  | { ok: false; error: { message: string } };

/** The queue's server calls, passed in by the route so the components import no server module */
export interface QueueActions {
  approve: (input: DecisionInput, idempotencyKey: string) => Promise<DecisionResult>;
  reject: (input: RejectInput, idempotencyKey: string) => Promise<DecisionResult>;
  loadMore: (status: ReviewStatus, after: ReviewCursor) => Promise<ReviewPage>;
  photoUrl: (fileId: string) => Promise<{ url: string }>;
}
