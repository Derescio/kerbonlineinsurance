import type { ReviewTag } from "#/server/db/schema/values";

// What a visitor may see of published reviews (6.9). Server-free, so components can import it.

export type PublicProduct = "car" | "home";
export const publicProducts = ["car", "home"] as const satisfies readonly PublicProduct[];

export type StarCount = 1 | 2 | 3 | 4 | 5;

export interface PublicReviewFilters {
  product?: PublicProduct;
  stars?: StarCount;
  tag?: ReviewTag;
}

export interface PublicReview {
  id: string;
  shownAs: string;
  product: PublicProduct;
  rating: number;
  title: string;
  body: string;
  tags: ReviewTag[];
  publishedAt: Date;
  photoIds: string[];
}

export interface PublicReviewSummary {
  count: number;
  /** One decimal; null with no reviews */
  average: number | null;
  stars: Record<StarCount, number>;
  /** Tags with a count above 0, most first, ties in the tag list's order */
  tags: { tag: ReviewTag; count: number }[];
}

/** `at` is ISO, millisecond-truncated, as 6.8's ReviewCursor */
export interface PublicReviewCursor {
  at: string;
  id: string;
}

export interface PublicReviewPage {
  reviews: PublicReview[];
  next: PublicReviewCursor | null;
}

export const PUBLIC_PAGE_SIZE = 10;
