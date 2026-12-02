import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { AuthzError, RateLimitError } from "#/server/auth/errors";
import type { SentMessage } from "#/server/data/claim-messages";
import { actorMiddleware } from "#/server/auth/middleware";
import type { ClaimsCentre, DraftView, SubmittedView } from "#/server/data/claims";
import type {
  CreateUploadInput,
  FileLink,
  MyClaimFile,
  UploadResult,
  UploadTicket,
} from "#/server/data/files";

import { xhrPut, type UploadDeps } from "#/features/uploads/client";

import type { ClaimDetailsInput } from "./schema";

// The claim steps' server functions (6.4). Server modules are imported inside the handlers so the
// database stays server-side. Reads are never cached; each write carries one idempotency key per
// press, as 6.3's settings do.

const noStore = () => setResponseHeader("Cache-Control", "private, no-store");

async function orNotFound<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AuthzError && error.code === "NOT_FOUND") throw notFound();
    throw error;
  }
}

export const getMyClaimsCentreFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<ClaimsCentre> => {
    noStore();
    const { getMyClaimsCentre } = await import("#/server/data/claims");
    return getMyClaimsCentre(context.actor, {});
  });

export type DraftRead = { status: "draft"; claim: DraftView } | { status: "submitted" };

/** A draft by reference: someone else's, or a missing one, is the not-found page */
export const getMyClaimDraftFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { reference: string }) => ({ reference: String(input?.reference ?? "") }))
  .handler(async ({ context, data }): Promise<DraftRead> => {
    noStore();
    const { getMyClaimDraft } = await import("#/server/data/claims");
    return orNotFound(() => getMyClaimDraft(context.actor, data));
  });

interface Envelope<I> {
  input: I;
  idempotencyKey: string;
}

export const startMyClaimFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: Envelope<{ policyReference: string; incidentType: string }>) => data)
  .handler(
    async ({ context, data }): Promise<WriteResult<{ reference: string; resumed: boolean }>> => {
      const { startMyClaim } = await import("#/server/data/claim-drafts");
      return orNotFound(() => startMyClaim(context.actor, data, { headers: getRequestHeaders() }));
    },
  );

export const saveMyClaimIncidentFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: Envelope<{ reference: string; version: number; incidentType: string }>) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ version: number }>> => {
    const { saveMyClaimIncident } = await import("#/server/data/claim-drafts");
    return orNotFound(() =>
      saveMyClaimIncident(context.actor, data, { headers: getRequestHeaders() }),
    );
  });

export type DetailsEnvelope = Envelope<
  ClaimDetailsInput & { reference: string; version: number; mode: "draft" | "submit" }
>;

export const saveMyClaimDetailsFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: DetailsEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ version: number }>> => {
    const { saveMyClaimDetails } = await import("#/server/data/claim-drafts");
    return orNotFound(() =>
      saveMyClaimDetails(context.actor, data, { headers: getRequestHeaders() }),
    );
  });

export const deleteMyClaimDraftFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: Envelope<{ reference: string }>) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ deleted: true }>> => {
    const { deleteMyClaimDraft } = await import("#/server/data/claim-drafts");
    return orNotFound(() =>
      deleteMyClaimDraft(context.actor, data, { headers: getRequestHeaders() }),
    );
  });

// --- 6.5: documents, review and submit ---

export type SubmittedRead = { status: "submitted"; claim: SubmittedView } | { status: "draft" };

/** The Submitted page's claim: someone else's, or a missing one, is the not-found page */
export const getMySubmittedClaimFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { reference: string }) => ({ reference: String(input?.reference ?? "") }))
  .handler(async ({ context, data }): Promise<SubmittedRead> => {
    noStore();
    const { getMySubmittedClaim } = await import("#/server/data/claims");
    return orNotFound(() => getMySubmittedClaim(context.actor, data));
  });

/** The claim's photos and documents, with a thumbnail link for each ready photo */
export const listMyClaimFilesFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { claimId: string }) => ({ claimId: String(input?.claimId ?? "") }))
  .handler(async ({ context, data }): Promise<MyClaimFile[]> => {
    noStore();
    const { listMyClaimFiles } = await import("#/server/data/files");
    return orNotFound(() => listMyClaimFiles(context.actor, data));
  });

// The 4.10 upload writes, for real pages (the /dev/uploads ones are devOnly)

export const createClaimUploadFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((input: CreateUploadInput) => input)
  .handler(async ({ context, data }): Promise<WriteResult<UploadTicket>> => {
    const { createUpload } = await import("#/server/data/files");
    return orNotFound(() =>
      createUpload(context.actor, { input: data }, { headers: getRequestHeaders() }),
    );
  });

export const confirmClaimUploadFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((input: { fileId: string }) => input)
  .handler(async ({ context, data }): Promise<WriteResult<UploadResult>> => {
    const { confirmUpload } = await import("#/server/data/files");
    return orNotFound(() =>
      confirmUpload(context.actor, { input: data }, { headers: getRequestHeaders() }),
    );
  });

export const removeClaimFileFn = createServerFn({ method: "POST" })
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

export const openClaimFileFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { fileId: string }) => input)
  .handler(async ({ context, data }): Promise<FileLink> => {
    noStore();
    const { getMyFileUrl } = await import("#/server/data/files");
    return orNotFound(() => getMyFileUrl(context.actor, data));
  });

/** The browser upload's server calls, for `uploadFile` */
export const claimUploadDeps: UploadDeps = {
  createUpload: (input) => createClaimUploadFn({ data: input }),
  confirmUpload: (fileId) => confirmClaimUploadFn({ data: { fileId } }),
  put: xhrPut,
};

// --- 6.6: the claim page ---

export type ClaimPageRead = Awaited<
  ReturnType<typeof import("#/server/data/claims").getMyClaimPage>
>;

/** A sent claim's page: someone else's, or a missing one, is the not-found page */
export const getMyClaimPageFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { reference: string }) => ({ reference: String(input?.reference ?? "") }))
  .handler(async ({ context, data }): Promise<ClaimPageRead> => {
    noStore();
    const { getMyClaimPage } = await import("#/server/data/claims");
    return orNotFound(() => getMyClaimPage(context.actor, data));
  });

export const markMyClaimSeenFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((input: { reference: string; upTo: string }) => input)
  .handler(
    async ({
      context,
      data,
    }): Promise<WriteResult<{ messages: number; notifications: number }>> => {
      const { markMyClaimSeen } = await import("#/server/data/claim-messages");
      return orNotFound(() =>
        markMyClaimSeen(context.actor, { input: data }, { headers: getRequestHeaders() }),
      );
    },
  );

/** A send refused by the hourly limit says so, so the page can offer no retry (decision 8) */
export type SendMessageResult = WriteResult<SentMessage> | { ok: false; limited: true };

export const sendMyClaimMessageFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: Envelope<{ reference: string; body: string }>) => data)
  .handler(async ({ context, data }): Promise<SendMessageResult> => {
    const { sendMyClaimMessage } = await import("#/server/data/claim-messages");
    try {
      return await orNotFound(() =>
        sendMyClaimMessage(context.actor, data, { headers: getRequestHeaders() }),
      );
    } catch (error) {
      if (error instanceof RateLimitError) return { ok: false, limited: true };
      throw error;
    }
  });

export type SubmitResult = WriteResult<{ reference: string; alreadySubmitted: boolean }>;

export const submitMyClaimFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(
    (data: Envelope<{ reference: string; version: number; declarationAccepted: boolean }>) => data,
  )
  .handler(async ({ context, data }): Promise<SubmitResult> => {
    const [{ submitMyClaim }, { runEmailSoon }] = await Promise.all([
      import("#/server/data/claim-drafts"),
      import("#/server/data/job-rows"),
    ]);
    const result = await orNotFound(() =>
      submitMyClaim(context.actor, data, { headers: getRequestHeaders() }),
    );
    if (!result.ok) return result;
    // A replay returns the same job id; running it again is a no-op (the job and Resend's key)
    if (result.data.emailJob !== null) await runEmailSoon(result.data.emailJob);
    const { reference, alreadySubmitted } = result.data;
    return { ok: true, data: { reference, alreadySubmitted } };
  });
