import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { AuthzError, RateLimitError } from "#/server/auth/errors";
import { actorMiddleware } from "#/server/auth/middleware";
import type { FileLink } from "#/server/data/files";
import type { ReviewStatus } from "#/server/db/schema/values";

import type {
  AuditLastCheck,
  AuditPage,
  AuditPerson,
  AuditSearch,
  VerifyOutcome,
  AddStaffInput,
  ChangeRolesInput,
  StaffActions,
  StaffListing,
  StaffStatus,
  DecisionInput,
  RejectInput,
  ReviewCounts,
  ReviewCursor,
  ReviewPage,
  StaffConsoleData,
} from "./types";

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

export type ServerDecisionResult = WriteResult<{
  reviewId: string;
  status: "published" | "rejected";
}>;

export const staffApproveReviewFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: DecisionInput; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<ServerDecisionResult> => {
    const { staffApproveReview } = await import("#/server/data/review-moderation");
    return staffApproveReview(context.actor, data, { headers: getRequestHeaders() });
  });

export const staffRejectReviewFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: RejectInput; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<ServerDecisionResult> => {
    const { staffRejectReview } = await import("#/server/data/review-moderation");
    return staffRejectReview(context.actor, data, { headers: getRequestHeaders() });
  });

// ---- The staff page (6.8b) ----

export const staffListMembersFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { status: StaffStatus }) => input)
  .handler(async ({ context, data }): Promise<StaffListing> => {
    noStore();
    const { staffListMembers } = await import("#/server/data/staff-admin");
    return orNotFound(() => staffListMembers(context.actor, data));
  });

export const staffOpenClaimCountFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { userId: string }) => ({ userId: String(input?.userId ?? "") }))
  .handler(async ({ context, data }): Promise<{ count: number }> => {
    noStore();
    const { staffOpenClaimCount } = await import("#/server/data/staff-admin");
    return orNotFound(() => staffOpenClaimCount(context.actor, data));
  });

type Answer<K extends keyof StaffActions> = Awaited<ReturnType<StaffActions[K]>>;

export const staffAddMemberFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: AddStaffInput; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<Answer<"add">> => {
    noStore();
    const { staffAddMember } = await import("#/server/data/staff-admin");
    return staffAddMember(context.actor, data, { headers: getRequestHeaders() });
  });

export const staffChangeRolesFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: ChangeRolesInput; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<Answer<"changeRoles">> => {
    noStore();
    const { staffChangeRoles } = await import("#/server/data/staff-admin");
    return staffChangeRoles(context.actor, data, { headers: getRequestHeaders() });
  });

export const staffDeactivateFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: { userId: string }; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<Answer<"deactivate">> => {
    noStore();
    const { staffDeactivate } = await import("#/server/data/staff-admin");
    return staffDeactivate(context.actor, data, { headers: getRequestHeaders() });
  });

export const staffReactivateFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: { userId: string }; idempotencyKey: string }) => data)
  .handler(async ({ context, data }): Promise<Answer<"reactivate">> => {
    noStore();
    const { staffReactivate } = await import("#/server/data/staff-admin");
    return staffReactivate(context.actor, data, { headers: getRequestHeaders() });
  });

// The audit log (6.8c). The email lookup is a POST, so a customer's email never sits in a URL.

export const auditListFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: AuditSearch) => input)
  .handler(async ({ context, data }): Promise<AuditPage> => {
    noStore();
    const { auditList } = await import("#/server/data/audit-viewer");
    const { before, after, ...filters } = data;
    return orNotFound(() => auditList(context.actor, { filters, before, after }));
  });

export const auditStaffPeopleFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<AuditPerson[]> => {
    noStore();
    const { auditStaffPeople } = await import("#/server/data/audit-viewer");
    return orNotFound(() => auditStaffPeople(context.actor, {}));
  });

export const auditPersonLabelFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((data: { userId: string }) => data)
  .handler(async ({ context, data }): Promise<AuditPerson> => {
    noStore();
    const { auditPersonLabel } = await import("#/server/data/audit-viewer");
    return orNotFound(() => auditPersonLabel(context.actor, data));
  });

export const auditLastCheckFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<AuditLastCheck | null> => {
    noStore();
    const { auditLastCheck } = await import("#/server/data/audit-viewer");
    return orNotFound(() => auditLastCheck(context.actor, {}));
  });

export const auditFindPersonFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { email: string }) => data)
  .handler(
    async ({
      context,
      data,
    }): Promise<{ userId: string } | { error: "not_found" | "rate_limited" }> => {
      noStore();
      const { auditFindPerson } = await import("#/server/data/audit-viewer");
      try {
        return await orNotFound(() => auditFindPerson(context.actor, data));
      } catch (error) {
        if (error instanceof RateLimitError) return { error: "rate_limited" };
        throw error;
      }
    },
  );

export const auditVerifyFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<VerifyOutcome> => {
    noStore();
    const { auditVerify } = await import("#/server/data/audit-viewer");
    return orNotFound(() => auditVerify(context.actor));
  });
