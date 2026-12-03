import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { AuthzError } from "#/server/auth/errors";
import { actorMiddleware } from "#/server/auth/middleware";
import type { FileLink } from "#/server/data/files";
import type { ReviewRejectReason, ReviewStatus } from "#/server/db/schema/values";

import type { ReviewCounts, ReviewCursor, ReviewPage, StaffConsoleData } from "./types";

// The staff console's server functions (6.8). Server modules are imported inside the handlers so
// the database stays server-side; StaffConsole and the queue get these as props from the routes.
// A refused read is the not-found page: the guard already sent customers away.

const noStore = () => setResponseHeader("Cache-Control", "private, no-store");

async function orNotFound<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AuthzError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")) {
      throw notFound();
    }
    throw error;
  }
}

export const getStaffConsoleFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<StaffConsoleData> => {
    noStore();
    const { getStaffConsole } = await import("#/server/data/review-moderation");
    return orNotFound(() => getStaffConsole(context.actor, {}));
  });

export const staffListReviewsFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { status: ReviewStatus; after?: ReviewCursor }) => input)
  .handler(async ({ context, data }): Promise<ReviewPage> => {
    noStore();
    const { staffListReviews } = await import("#/server/data/review-moderation");
    return orNotFound(() => staffListReviews(context.actor, data));
  });

export const staffReviewCountsFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<ReviewCounts> => {
    noStore();
    const { staffReviewCounts } = await import("#/server/data/review-moderation");
    return orNotFound(() => staffReviewCounts(context.actor, {}));
  });

export const staffGetReviewPhotoUrlFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { fileId: string }) => ({ fileId: String(input?.fileId ?? "") }))
  .handler(async ({ context, data }): Promise<FileLink> => {
    noStore();
    const { staffGetReviewPhotoUrl } = await import("#/server/data/review-moderation");
    return orNotFound(() => staffGetReviewPhotoUrl(context.actor, data));
  });

export interface DecisionInput {
  reviewId: string;
  seenUpdatedAt: string;
  seenPhotoIds: string[];
}

export type RejectInput = DecisionInput & {
  from: "pending" | "published";
  reason: ReviewRejectReason;
};

export type DecisionResult = WriteResult<{ reviewId: string; status: "published" | "rejected" }>;

export const staffApproveReviewFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: DecisionInput; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<DecisionResult> => {
    const { staffApproveReview } = await import("#/server/data/review-moderation");
    return staffApproveReview(context.actor, data, { headers: getRequestHeaders() });
  });

export const staffRejectReviewFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: RejectInput; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<DecisionResult> => {
    const { staffRejectReview } = await import("#/server/data/review-moderation");
    return staffRejectReview(context.actor, data, { headers: getRequestHeaders() });
  });
