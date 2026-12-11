import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import { UploadError, uploadFile, xhrPut, type UploadDeps } from "#/features/uploads/client";
import type { WriteResult } from "#/lib/validation";
import { AuthzError, RateLimitError } from "#/server/auth/errors";
import { actorMiddleware } from "#/server/auth/middleware";
import type { CreateUploadInput, UploadResult, UploadTicket } from "#/server/data/files";
import type { ReviewPage } from "#/server/data/reviews";
import { UPLOAD_COPY } from "#/server/uploads/limits";

import type { ReviewSubmission, SaveResult } from "./ReviewPage";
import type { PhotoDeps } from "./use-review-photos";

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

// The 4.10 upload writes for a review's photos (6.7, decision 6). createUpload checks the review is
// the customer's own and pending; deleteMyFile removes only from a pending review.

export const createReviewUploadFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((input: CreateUploadInput) => input)
  .handler(async ({ context, data }): Promise<WriteResult<UploadTicket>> => {
    const { createUpload } = await import("#/server/data/files");
    return orNotFound(() =>
      createUpload(context.actor, { input: data }, { headers: getRequestHeaders() }),
    );
  });

export const confirmReviewUploadFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((input: { fileId: string }) => input)
  .handler(async ({ context, data }): Promise<WriteResult<UploadResult>> => {
    const { confirmUpload } = await import("#/server/data/files");
    return orNotFound(() =>
      confirmUpload(context.actor, { input: data }, { headers: getRequestHeaders() }),
    );
  });

export const removeReviewPhotoFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((input: { fileId: string }) => input)
  .handler(
    async ({ context, data }): Promise<WriteResult<{ fileId: string; status: "deleted" }>> => {
      const { deleteMyFile } = await import("#/server/data/files");
      return orNotFound(() =>
        deleteMyFile(context.actor, { input: data }, { headers: getRequestHeaders() }),
      );
    },
  );

const uploadDeps: UploadDeps = {
  createUpload: (input) => createReviewUploadFn({ data: input }),
  confirmUpload: (fileId) => confirmReviewUploadFn({ data: { fileId } }),
  put: xhrPut,
};

/** The review page's photo calls: a photo the server refuses after upload is a failure too */
export const reviewPhotoDeps: PhotoDeps = {
  upload: async (file, reviewId, onProgress) => {
    const result = await uploadFile(
      file,
      { kind: "review_photo", parentId: reviewId },
      uploadDeps,
      onProgress,
    );
    if (result.status !== "ready")
      throw new UploadError(result.message ?? UPLOAD_COPY.uploadFailed);
    return { fileId: result.fileId };
  },
  remove: async (fileId) => (await removeReviewPhotoFn({ data: { fileId } })).ok,
};
