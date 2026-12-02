import { eq } from "drizzle-orm";

import type { Db } from "#/server/db/client";
import { reviews } from "#/server/db/schema";
import type { ReviewStatus, ReviewTag } from "#/server/db/schema/values";

// A policy's review as the policy page shows it (6.7, decision 8). A row helper, not a read: the
// caller has already checked the policy is the actor's.

export interface ReviewSummary {
  rating: number;
  tags: ReviewTag[];
  title: string;
  body: string;
  status: ReviewStatus;
  moderationReason: string | null;
  publishedAt: Date | null;
}

export const reviewSummaryColumns = {
  rating: reviews.rating,
  tags: reviews.tags,
  title: reviews.title,
  body: reviews.body,
  status: reviews.status,
  moderationReason: reviews.moderationReason,
  publishedAt: reviews.publishedAt,
};

export async function reviewSummaryOf(db: Db, policyId: string): Promise<ReviewSummary | null> {
  const [row] = await db
    .select(reviewSummaryColumns)
    .from(reviews)
    .where(eq(reviews.policyId, policyId));
  return row ? { ...row, status: row.status as ReviewStatus } : null;
}
