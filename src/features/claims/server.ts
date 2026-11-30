import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { AuthzError } from "#/server/auth/errors";
import { actorMiddleware } from "#/server/auth/middleware";
import type { ClaimsCentre, DraftView } from "#/server/data/claims";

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
