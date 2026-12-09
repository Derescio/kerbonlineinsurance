import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { AuthzError, RateLimitError } from "#/server/auth/errors";
import { actorMiddleware } from "#/server/auth/middleware";
import type { FileLink } from "#/server/data/files";
import type { ReviewStatus } from "#/server/db/schema/values";

import type {
  AssignableHandler,
  ClaimActions,
  ClaimCursor,
  ClaimOwner,
  ClaimStatusFilter,
  MoveInput,
  SettlementInput,
  StaffClaimCounts,
  StaffClaimPage,
  StaffClaimView,
} from "./claims/types";
import type {
  ChangeDecided,
  ChangeDecision,
  ChangePrice,
  ChangeReferralView,
  QueuePage,
  ReferralCursor,
  ReferralDecided,
  ReferralDecision,
  ReferralPage,
  ReferralPreview,
  ReferralProductFilter,
  ReferralStatusFilter,
  ReferralTypeFilter,
  ReferralView,
} from "./referrals/types";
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

// ---- The claims console (6.10) ----

export const staffListClaimsFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator(
    (input: { owner: ClaimOwner; status: ClaimStatusFilter; after?: ClaimCursor }) => input,
  )
  .handler(async ({ context, data }): Promise<StaffClaimPage> => {
    noStore();
    const { staffListClaims } = await import("#/server/data/claims-staff");
    return orNotFound(() => staffListClaims(context.actor, data));
  });

export const staffClaimCountsFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<StaffClaimCounts> => {
    noStore();
    const { staffClaimCounts } = await import("#/server/data/claims-staff");
    return orNotFound(() => staffClaimCounts(context.actor, {}));
  });

export const staffAssignableHandlersFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<AssignableHandler[]> => {
    noStore();
    const { staffAssignableHandlers } = await import("#/server/data/claims-staff");
    return orNotFound(() => staffAssignableHandlers(context.actor, {}));
  });

export const staffGetClaimFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { reference: string }) => ({ reference: String(input?.reference ?? "") }))
  .handler(async ({ context, data }): Promise<StaffClaimView> => {
    noStore();
    const { staffGetClaim } = await import("#/server/data/claims-staff");
    return orNotFound(() => staffGetClaim(context.actor, data));
  });

export const staffGetClaimFileUrlFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { fileId: string }) => ({ fileId: String(input?.fileId ?? "") }))
  .handler(async ({ context, data }): Promise<FileLink> => {
    noStore();
    const { staffGetFileUrl } = await import("#/server/data/files");
    return orNotFound(() => staffGetFileUrl(context.actor, data));
  });

type Claim<K extends keyof ClaimActions> = Awaited<ReturnType<ClaimActions[K]>>;
const envelope = <I>(data: { input: I; idempotencyKey: string }) => data;

export const staffAssignClaimFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<{ claimId: string; version: number }>)
  .handler(async ({ context, data }): Promise<Claim<"assign">> => {
    noStore();
    const { staffAssignClaim } = await import("#/server/data/claims-staff");
    return staffAssignClaim(context.actor, data, { headers: getRequestHeaders() }) as Promise<
      Claim<"assign">
    >;
  });

export const staffReassignClaimFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<{ claimId: string; version: number; toUserId: string | null }>)
  .handler(async ({ context, data }): Promise<Claim<"reassign">> => {
    noStore();
    const { staffReassignClaim } = await import("#/server/data/claims-staff");
    return staffReassignClaim(context.actor, data, { headers: getRequestHeaders() }) as Promise<
      Claim<"reassign">
    >;
  });

export const staffMoveClaimFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<MoveInput>)
  .handler(async ({ context, data }): Promise<Claim<"move">> => {
    noStore();
    const { staffMoveClaim } = await import("#/server/data/claims-staff");
    return staffMoveClaim(context.actor, data, { headers: getRequestHeaders() }) as Promise<
      Claim<"move">
    >;
  });

export const staffSaveSettlementFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<SettlementInput>)
  .handler(async ({ context, data }): Promise<Claim<"saveSettlement">> => {
    noStore();
    const { staffSaveSettlement } = await import("#/server/data/claims-staff");
    return staffSaveSettlement(context.actor, data, { headers: getRequestHeaders() }) as Promise<
      Claim<"saveSettlement">
    >;
  });

export const staffMarkPaidFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<{ claimId: string; version: number }>)
  .handler(async ({ context, data }): Promise<Claim<"markPaid">> => {
    noStore();
    const { staffMarkPaid } = await import("#/server/data/claims-staff");
    return staffMarkPaid(context.actor, data, { headers: getRequestHeaders() }) as Promise<
      Claim<"markPaid">
    >;
  });

export const staffReplyToClaimFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<{ claimId: string; body: string }>)
  .handler(async ({ context, data }): Promise<Claim<"reply">> => {
    noStore();
    const { staffReplyToClaim } = await import("#/server/data/claims-staff");
    return staffReplyToClaim(context.actor, data, { headers: getRequestHeaders() });
  });

export const staffAddClaimNoteFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<{ claimId: string; note: string }>)
  .handler(async ({ context, data }): Promise<Claim<"note">> => {
    noStore();
    const { staffAddClaimNote } = await import("#/server/data/claims-staff");
    return staffAddClaimNote(context.actor, data, { headers: getRequestHeaders() });
  });

// The staff referral queue (6.11): reads by permission, the decision as an idempotent write

export const staffListReferralsFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator(
    (input: {
      status: ReferralStatusFilter;
      product: ReferralProductFilter;
      q?: string;
      after?: ReferralCursor;
    }) => input,
  )
  .handler(async ({ context, data }): Promise<ReferralPage> => {
    noStore();
    const { staffListReferrals } = await import("#/server/data/referrals");
    return orNotFound(() => staffListReferrals(context.actor, data));
  });

/** The queue with referred policy changes (6.11b, decision 6) */
export const staffListQueueFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator(
    (input: {
      status: ReferralStatusFilter;
      product: ReferralProductFilter;
      type?: ReferralTypeFilter;
      q?: string;
      after?: ReferralCursor;
    }) => input,
  )
  .handler(async ({ context, data }): Promise<QueuePage> => {
    noStore();
    const { staffListQueue } = await import("#/server/data/referrals");
    return orNotFound(() => staffListQueue(context.actor, data));
  });

export const staffGetChangeReferralFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { id: string }) => ({ id: String(input?.id ?? "") }))
  .handler(async ({ context, data }): Promise<ChangeReferralView> => {
    noStore();
    const { staffGetChangeReferral } = await import("#/server/data/change-referrals");
    return orNotFound(() => staffGetChangeReferral(context.actor, data));
  });

export const staffPreviewChangeReferralFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { changeId: string; loadingPercent: number }) => input)
  .handler(async ({ context, data }): Promise<ChangePrice | null> => {
    noStore();
    const { staffPreviewChangeReferral } = await import("#/server/data/change-referrals");
    return orNotFound(() => staffPreviewChangeReferral(context.actor, data));
  });

export const staffDecideChangeReferralFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<ChangeDecision>)
  .handler(async ({ context, data }): Promise<WriteResult<ChangeDecided>> => {
    noStore();
    const { staffDecideChangeReferral } = await import("#/server/data/change-referrals");
    return staffDecideChangeReferral(context.actor, data, { headers: getRequestHeaders() });
  });

export const staffReferralCountFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<{ waiting: number }> => {
    noStore();
    const { staffReferralCount } = await import("#/server/data/referrals");
    return orNotFound(() => staffReferralCount(context.actor, {}));
  });

export const staffGetReferralFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { reference: string; product: string }) => ({
    reference: String(input?.reference ?? ""),
    product: String(input?.product ?? "") as "car" | "home" | "business",
  }))
  .handler(async ({ context, data }): Promise<ReferralView> => {
    noStore();
    const { staffGetReferral } = await import("#/server/data/referrals");
    return orNotFound(() => staffGetReferral(context.actor, data));
  });

export const staffPreviewReferralFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { quoteItemId: string; loadingPercent: number }) => input)
  .handler(async ({ context, data }): Promise<ReferralPreview> => {
    noStore();
    const { staffPreviewReferral } = await import("#/server/data/referrals");
    return orNotFound(() => staffPreviewReferral(context.actor, data));
  });

export const staffDecideReferralFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(envelope<ReferralDecision>)
  .handler(async ({ context, data }): Promise<WriteResult<ReferralDecided>> => {
    noStore();
    const { staffDecideReferral } = await import("#/server/data/referrals");
    return staffDecideReferral(context.actor, data, { headers: getRequestHeaders() });
  });
