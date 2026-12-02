import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import { AuthzError, RateLimitError } from "#/server/auth/errors";
import { actorMiddleware } from "#/server/auth/middleware";
import type { ReviewPage } from "#/server/data/reviews";

import type { ReviewSubmission, SaveResult } from "./ReviewPage";

// The review page's server functions (6.7). Server modules are imported inside the handlers so the
// database stays server-side. Reads are never cached; each save carries one idempotency key.

const noStore = () => setResponseHeader("Cache-Control", "private, no-store");

async function orNotFound<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AuthzError && error.code === "NOT_FOUND") throw notFound();
    throw error;
  }
}

interface Envelope {
  input: ReviewSubmission;
  idempotencyKey: string;
}

/** A policy's review page: someone else's policy, or a missing one, is the not-found page */
export const getMyReviewPageFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { reference: string }) => ({ reference: String(input?.reference ?? "") }))
  .handler(async ({ context, data }): Promise<ReviewPage> => {
    noStore();
    const { getMyReviewPage } = await import("#/server/data/reviews");
    return orNotFound(() => getMyReviewPage(context.actor, data));
  });

export const saveMyReviewFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { kind: "submit" | "update" } & Envelope) => data)
  .handler(async ({ context, data }): Promise<SaveResult> => {
    const { submitMyReview, updateMyReview } = await import("#/server/data/reviews");
    const write = data.kind === "update" ? updateMyReview : submitMyReview;
    try {
      return await orNotFound(() =>
        write(
          context.actor,
          { input: data.input, idempotencyKey: data.idempotencyKey },
          { headers: getRequestHeaders() },
        ),
      );
    } catch (error) {
      if (error instanceof RateLimitError) return { ok: false, limited: true };
      throw error;
    }
  });
