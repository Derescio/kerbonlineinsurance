import { and, asc, count, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import { shownAs } from "#/features/reviews/review-model";
import { REVIEW_REJECT_REASON_LABELS } from "#/features/reviews/schema";
import {
  REVIEW_CHANGED,
  ROLE_LABELS,
  type ModerationReview,
  type ReviewCounts,
  type ReviewPage,
  type StaffConsoleData,
} from "#/features/staff/types";
import { audit } from "#/server/audit/audit";
import { assertNoConflict, requirePermission, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import { customers, files, policies, reviews } from "#/server/db/schema";
import {
  reviewRejectReasons,
  type Product,
  reviewStatuses,
  type ReviewRejectReason,
  type ReviewStatus,
  type ReviewTag,
} from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import { getObjectStore } from "#/server/uploads/store";

import { waitingCount } from "./referral-rows";
import { countsFor as claimCounts } from "./claim-staff-rows";
import { defineRead, defineWrite, rejected } from "./define";
import { linkFor } from "./file-rows";
import type { FileLink } from "./files";
import { notify } from "./notification-rows";

// Staff moderating customers' reviews (6.8). Reads need reviews.moderate and leave out the staff
// member's own reviews; the writes refuse a decision on a review that changed since it was read.

export const PAGE_SIZE = 20;

/** Each tab's sort column and direction (decision 3) */
const TAB_ORDER = {
  pending: { column: reviews.updatedAt, direction: "asc" },
  published: { column: reviews.publishedAt, direction: "desc" },
  rejected: { column: reviews.moderatedAt, direction: "desc" },
} as const;

/** Times compared at millisecond precision: a JS Date, and so the browser, has no microseconds */
const toMs = (column: SQL | AnyPgColumn) => sql`date_trunc('milliseconds', ${column})`;

const notMine = (actor: Actor) =>
  actor.customerId === null ? undefined : ne(reviews.customerId, actor.customerId);

const cursorSchema = z.object({ at: z.iso.datetime(), id: z.uuid() });

export const staffListReviews = defineRead(
  "reviews.moderate",
  z.object({ status: z.enum(reviewStatuses), after: cursorSchema.optional() }),
  async (actor, { status, after }, db): Promise<ReviewPage> => {
    const { column, direction } = TAB_ORDER[status];
    const sortAt = toMs(column);
    const keyset = after
      ? direction === "asc"
        ? sql`(${sortAt}, ${reviews.id}) > (${after.at}::timestamptz, ${after.id}::uuid)`
        : sql`(${sortAt}, ${reviews.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`
      : undefined;
    const order = direction === "asc" ? asc : desc;

    const rows = await db
      .select({
        id: reviews.id,
        rating: reviews.rating,
        tags: reviews.tags,
        title: reviews.title,
        body: reviews.body,
        status: reviews.status,
        reason: reviews.moderationReason,
        firstName: customers.firstName,
        lastName: customers.lastName,
        product: policies.product,
        reference: policies.reference,
        createdAt: reviews.createdAt,
        updatedAt: reviews.updatedAt,
        publishedAt: reviews.publishedAt,
        moderatedAt: reviews.moderatedAt,
        sortAt: sql<string>`to_char(${sortAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
      })
      .from(reviews)
      .innerJoin(policies, eq(policies.id, reviews.policyId))
      .innerJoin(customers, eq(customers.id, reviews.customerId))
      .where(and(eq(reviews.status, status), notMine(actor), keyset))
      .orderBy(order(sortAt), order(reviews.id))
      .limit(PAGE_SIZE + 1);

    const page = rows.slice(0, PAGE_SIZE);
    const photos = await photosOf(
      db,
      page.map((r) => r.id),
    );
    const last = page.at(-1);
    return {
      reviews: page.map(({ firstName, lastName, sortAt: _sortAt, ...row }): ModerationReview => ({
        ...row,
        tags: row.tags as ReviewTag[],
        status: row.status as ReviewStatus,
        reason: row.reason as ReviewRejectReason | null,
        product: row.product as Product,
        shownAs: shownAs(firstName, lastName),
        photos: photos.get(row.id) ?? [],
      })),
      next: rows.length > PAGE_SIZE && last ? { at: last.sortAt, id: last.id } : null,
    };
  },
);

async function photosOf(db: Db, reviewIds: string[]) {
  const byReview = new Map<string, ModerationReview["photos"]>();
  if (reviewIds.length === 0) return byReview;
  const store = getObjectStore();
  const rows = await db
    .select({
      id: files.id,
      reviewId: files.reviewId,
      status: files.status,
      thumbKey: files.thumbKey,
    })
    .from(files)
    .where(and(inArray(files.reviewId, reviewIds), eq(files.status, "ready")))
    .orderBy(asc(files.createdAt), asc(files.id));
  for (const row of rows) {
    const list = byReview.get(row.reviewId!) ?? [];
    list.push({
      id: row.id,
      thumbUrl:
        row.status === "ready" && row.thumbKey ? await store.presignGet(row.thumbKey) : null,
    });
    byReview.set(row.reviewId!, list);
  }
  return byReview;
}

async function countsFor(db: Db, actor: Actor): Promise<ReviewCounts> {
  const rows = await db
    .select({ status: reviews.status, n: count() })
    .from(reviews)
    .where(notMine(actor))
    .groupBy(reviews.status);
  const counts: ReviewCounts = { pending: 0, published: 0, rejected: 0 };
  for (const row of rows) counts[row.status as ReviewStatus] = row.n;
  return counts;
}

export const staffReviewCounts = defineRead(
  "reviews.moderate",
  z.object({}),
  async (actor, _input, db): Promise<ReviewCounts> => countsFor(db, actor),
);

/** A review photo at full size. Not audited: the customer sent it to be published (decision 10) */
export const staffGetReviewPhotoUrl = defineRead(
  "reviews.moderate",
  z.object({ fileId: z.uuid() }),
  async (actor, { fileId }, db): Promise<FileLink> => {
    const [file] = await db
      .select({
        id: files.id,
        objectKey: files.objectKey,
        thumbKey: files.thumbKey,
        mime: files.mime,
        customerId: reviews.customerId,
      })
      .from(files)
      .innerJoin(reviews, eq(reviews.id, files.reviewId))
      .where(and(eq(files.id, fileId), eq(files.status, "ready"), eq(files.kind, "review_photo")));
    if (!file) throw new AuthzError("NOT_FOUND");
    assertNoConflict(actor, file.customerId);
    return linkFor(file);
  },
);

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? words.at(-1)!.charAt(0) : "";
  return (first + last).toUpperCase();
}

/** Who is signed in to the console and which built tools they may open (decision 2) */
export const getStaffConsole = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<StaffConsoleData> => {
    if (!actor.staff) throw new AuthzError("NOT_FOUND");
    const { displayName, roles, permissions } = actor.staff;
    const role = roles.includes("admin") ? "admin" : roles[0];
    return {
      displayName,
      initials: initialsOf(displayName),
      roleLabel: (role && ROLE_LABELS[role as keyof typeof ROLE_LABELS]) ?? "Staff",
      nav: {
        claims: permissions.has("claims.read_all")
          ? {
              unassigned: (await claimCounts(db, actor)).unassigned,
              canAssign: permissions.has("claims.assign"),
            }
          : null,
        referrals: permissions.has("referrals.read")
          ? { waiting: await waitingCount(db, actor) }
          : null,
        imports: permissions.has("data.upload") ? {} : null,
        reviews: permissions.has("reviews.moderate")
          ? { pending: (await countsFor(db, actor)).pending }
          : null,
        staff: permissions.has("staff.manage") ? {} : null,
        audit: permissions.has("audit.read") ? {} : null,
      },
    };
  },
);

const decisionBase = {
  reviewId: z.uuid(),
  seenUpdatedAt: z.iso.datetime(),
  // Photos live in files, so adding or removing one leaves the review's updated_at alone
  seenPhotoIds: z.array(z.uuid()).max(10),
};

/** True when the review's photos aren't the ones the admin saw */
async function photosChanged(tx: Tx, reviewId: string, seen: readonly string[]) {
  const rows = await tx
    .select({ id: files.id })
    .from(files)
    .where(and(eq(files.reviewId, reviewId), eq(files.status, "ready")));
  const now = new Set(rows.map((r) => r.id));
  return now.size !== new Set(seen).size || seen.some((id) => !now.has(id));
}

interface Target {
  customerId: string;
  userId: string;
  reference: string;
  product: string;
}

async function targetOf(tx: Tx, actor: Actor, reviewId: string): Promise<Target> {
  const [row] = await tx
    .select({
      customerId: reviews.customerId,
      userId: customers.userId,
      reference: policies.reference,
      product: policies.product,
    })
    .from(reviews)
    .innerJoin(policies, eq(policies.id, reviews.policyId))
    .innerJoin(customers, eq(customers.id, reviews.customerId))
    .where(eq(reviews.id, reviewId))
    // Held until the decision commits, so a photo confirmed meanwhile waits and then sees the
    // new status (confirmUpload refuses a review that is not pending)
    .for("update", { of: reviews });
  if (!row) throw new AuthzError("NOT_FOUND");
  assertNoConflict(actor, row.customerId);
  return row;
}

/**
 * The one conditional update a decision makes: it matches only the status the admin acted from
 * and the time they saw, so a customer's edit or another admin's decision since leaves no row.
 * updated_at moves, as on every change: it is the data pipeline's watermark (0002's trigger).
 */
async function decide(
  tx: Tx,
  input: { reviewId: string; seenUpdatedAt: string },
  from: readonly ReviewStatus[],
  set: Partial<typeof reviews.$inferInsert>,
) {
  const [row] = await tx
    .update(reviews)
    .set({ ...set, moderatedAt: new Date() })
    .where(
      and(
        eq(reviews.id, input.reviewId),
        inArray(reviews.status, [...from]),
        sql`${toMs(reviews.updatedAt)} = ${input.seenUpdatedAt}::timestamptz`,
      ),
    )
    .returning({ id: reviews.id });
  return row ?? null;
}

const policyPath = (reference: string) => `/account/policies/${reference}`;

export const staffApproveReview = defineWrite(
  z.object(decisionBase),
  { idempotent: { action: "review.approve" } },
  async (actor, input, tx) => {
    requirePermission(actor, "reviews.moderate");
    const target = await targetOf(tx, actor, input.reviewId);
    const [before] = await tx
      .select({ status: reviews.status })
      .from(reviews)
      .where(eq(reviews.id, input.reviewId));
    // Only that status, so the audit row's `from` is the one the update replaced
    const from = before!.status as ReviewStatus;
    if (from !== "pending" && from !== "rejected") return rejected(REVIEW_CHANGED);
    if (await photosChanged(tx, input.reviewId, input.seenPhotoIds)) {
      return rejected(REVIEW_CHANGED);
    }
    const done = await decide(tx, input, [from], {
      status: "published",
      publishedAt: new Date(),
      moderationReason: null,
    });
    if (!done) return rejected(REVIEW_CHANGED);
    await audit(tx, {
      actor,
      action: "review.published",
      entityId: input.reviewId,
      changes: { from, to: "published", reason: null },
    });
    await notify(tx, {
      userId: target.userId,
      type: "review.published",
      title: "Your review is live",
      body: `Thanks for reviewing your ${target.product} insurance. It’s now on our site.`,
      linkPath: policyPath(target.reference),
    });
    return { reviewId: input.reviewId, status: "published" as const };
  },
);

/** Reject (from pending) and Take down (from published) are one write (decision 8) */
export const staffRejectReview = defineWrite(
  z.object({
    ...decisionBase,
    from: z.enum(["pending", "published"]),
    reason: z.enum(reviewRejectReasons),
  }),
  { idempotent: { action: "review.reject" } },
  async (actor, input, tx) => {
    requirePermission(actor, "reviews.moderate");
    const target = await targetOf(tx, actor, input.reviewId);
    if (await photosChanged(tx, input.reviewId, input.seenPhotoIds)) {
      return rejected(REVIEW_CHANGED);
    }
    const done = await decide(tx, input, [input.from], {
      status: "rejected",
      publishedAt: null,
      moderationReason: input.reason,
    });
    if (!done) return rejected(REVIEW_CHANGED);
    await audit(tx, {
      actor,
      action: "review.rejected",
      entityId: input.reviewId,
      changes: { from: input.from, to: "rejected", reason: input.reason },
    });
    await notify(tx, {
      userId: target.userId,
      type: "review.rejected",
      title:
        input.from === "published"
          ? "We’ve taken your review down"
          : "Your review wasn’t published",
      body: `Reason: ${REVIEW_REJECT_REASON_LABELS[input.reason]}. You can edit it and send it again.`,
      linkPath: policyPath(target.reference),
    });
    return { reviewId: input.reviewId, status: "rejected" as const };
  },
);
