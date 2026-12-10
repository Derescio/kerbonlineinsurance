import { randomUUID } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { REVIEW_CHANGED, type ModerationReview } from "#/features/staff/types";
import { resolveActor, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, files, notifications, reviews } from "#/server/db/schema";
import type { StaffRole } from "#/server/db/schema/values";
import { setObjectStore } from "#/server/uploads/store";
import { UPLOAD_COPY } from "#/server/uploads/limits";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeCustomer, makeFile, makePolicy, makeReview, makeStaff } from "#/test/factories";

import {
  getStaffConsole,
  staffApproveReview,
  staffGetReviewPhotoUrl,
  staffListReviews,
  staffRejectReview,
  staffReviewCounts,
} from "./review-moderation";
import { confirmUpload } from "./files";

// Staff moderating reviews (6.8, decisions 3 and 7–10)

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  setObjectStore(new MemoryObjectStore());
  await truncateAll();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setObjectStore(null);
});

const ctx = { headers: new Headers() };

async function staff(roles: StaffRole[], over = {}) {
  const member = await makeStaff({ roles, displayName: "Rosa Alvarez", ...over });
  return (await resolveActor(getDb(), member.userId, { twoFactorVerifiedAt: new Date() }))!;
}

async function customerReview(over: Parameters<typeof makeReview>[0] = {}) {
  const customer = await makeCustomer({ firstName: "Jane", lastName: "Carter" });
  const policy = await makePolicy({ customerId: customer.id });
  const review = await makeReview({ policyId: policy.id, customerId: customer.id, ...over });
  return { customer, policy, review };
}

/** The updatedAt a browser would send back: the list's value after a JSON round trip */
async function seen(actor: Actor, id: string, status: "pending" | "published" | "rejected") {
  const page = await staffListReviews(actor, { status });
  const row = page.reviews.find((r) => r.id === id);
  if (!row) throw new Error(`review ${id} not in ${status}`);
  return JSON.parse(JSON.stringify(row.updatedAt)) as string;
}

const approve = (
  actor: Actor,
  reviewId: string,
  seenUpdatedAt: string,
  key = randomUUID(),
  seenPhotoIds: string[] = [],
) =>
  staffApproveReview(
    actor,
    { input: { reviewId, seenUpdatedAt, seenPhotoIds }, idempotencyKey: key },
    ctx,
  );

const reject = (
  actor: Actor,
  reviewId: string,
  seenUpdatedAt: string,
  from: "pending" | "published",
  reason = "personal_details",
  key = randomUUID(),
  seenPhotoIds: string[] = [],
) =>
  staffRejectReview(
    actor,
    { input: { reviewId, seenUpdatedAt, seenPhotoIds, from, reason }, idempotencyKey: key },
    ctx,
  );

const rowOf = async (id: string) =>
  (await getDb().select().from(reviews).where(eq(reviews.id, id)))[0]!;
const auditsOf = (id: string) =>
  getDb()
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityId, id),
        inArray(auditLog.action, ["review.published", "review.rejected"]),
      ),
    );
const notesOf = (userId: string) =>
  getDb().select().from(notifications).where(eq(notifications.userId, userId));

describe("staffApproveReview", () => {
  it("publishes, sets publishedAt and moderatedAt, clears the reason, and moves updatedAt (the pipeline watermark)", async () => {
    const admin = await staff(["admin"]);
    const { review } = await customerReview({ moderationReason: null });
    const before = await rowOf(review.id);
    const result = await approve(admin, review.id, await seen(admin, review.id, "pending"));
    expect(result).toEqual({ ok: true, data: { reviewId: review.id, status: "published" } });
    const after = await rowOf(review.id);
    expect(after.status).toBe("published");
    expect(after.publishedAt).toBeInstanceOf(Date);
    expect(after.moderatedAt).toBeInstanceOf(Date);
    expect(after.moderationReason).toBeNull();
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });

  it("writes one review.published audit row and one notification linking to the policy", async () => {
    const admin = await staff(["admin"]);
    const { customer, policy, review } = await customerReview();
    await approve(admin, review.id, await seen(admin, review.id, "pending"));
    const audits = await auditsOf(review.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "review.published",
      entityType: "review",
      actorUserId: admin.userId,
      changes: { from: "pending", to: "published", reason: null },
    });
    expect(await notesOf(customer.userId)).toEqual([
      expect.objectContaining({
        type: "review.published",
        title: "Your review is live",
        body: "Thanks for reviewing your car insurance. It’s now on our site.",
        linkPath: `/account/policies/${policy.reference}`,
      }),
    ]);
  });

  it("works on a never-edited review whose updatedAt has microseconds", async () => {
    const admin = await staff(["admin"]);
    const { review } = await customerReview();
    // defaultNow() stores microseconds; the list's Date (and so the browser) has milliseconds
    await getDb().execute(
      sql`update reviews set updated_at = '2026-12-02 14:05:00.123456+00' where id = ${review.id}`,
    );
    const result = await approve(admin, review.id, await seen(admin, review.id, "pending"));
    expect(result.ok).toBe(true);
  });

  it("publishes a rejected review again", async () => {
    const admin = await staff(["admin"]);
    const { review } = await customerReview({
      status: "rejected",
      moderationReason: "offensive",
      moderatedAt: new Date(),
    });
    const result = await approve(admin, review.id, await seen(admin, review.id, "rejected"));
    expect(result.ok).toBe(true);
    expect(await rowOf(review.id)).toMatchObject({ status: "published", moderationReason: null });
    expect((await auditsOf(review.id))[0]!.changes).toEqual({
      from: "rejected",
      to: "published",
      reason: null,
    });
  });
});

describe("staffRejectReview", () => {
  it("rejects with the reason and moderatedAt, and tells the customer why", async () => {
    const admin = await staff(["admin"]);
    const { customer, review } = await customerReview();
    const result = await reject(
      admin,
      review.id,
      await seen(admin, review.id, "pending"),
      "pending",
    );
    expect(result).toEqual({ ok: true, data: { reviewId: review.id, status: "rejected" } });
    expect(await rowOf(review.id)).toMatchObject({
      status: "rejected",
      moderationReason: "personal_details",
      publishedAt: null,
    });
    expect((await rowOf(review.id)).moderatedAt).toBeInstanceOf(Date);
    expect((await auditsOf(review.id))[0]).toMatchObject({
      action: "review.rejected",
      changes: { from: "pending", to: "rejected", reason: "personal_details" },
    });
    expect(await notesOf(customer.userId)).toEqual([
      expect.objectContaining({
        type: "review.rejected",
        title: "Your review wasn’t published",
        body: "Reason: Contains personal details. You can edit it and send it again.",
      }),
    ]);
  });

  it("takes down a published review, clearing publishedAt, with its own title", async () => {
    const admin = await staff(["admin"]);
    const { customer, review } = await customerReview({ status: "published" });
    const seenAt = await seen(admin, review.id, "published");
    const result = await reject(admin, review.id, seenAt, "published", "advertising");
    expect(result.ok).toBe(true);
    expect(await rowOf(review.id)).toMatchObject({ status: "rejected", publishedAt: null });
    expect((await auditsOf(review.id))[0]!.changes).toEqual({
      from: "published",
      to: "rejected",
      reason: "advertising",
    });
    expect(await notesOf(customer.userId)).toEqual([
      expect.objectContaining({
        title: "We’ve taken your review down",
        body: "Reason: Advertising or spam. You can edit it and send it again.",
      }),
    ]);
  });

  it("refuses a reason not on the list", async () => {
    const admin = await staff(["admin"]);
    const { review } = await customerReview();
    const seenAt = await seen(admin, review.id, "pending");
    const result = await reject(admin, review.id, seenAt, "pending", "rude");
    expect(result.ok).toBe(false);
  });
});

describe("a decision on a review that changed", () => {
  it("is REVIEW_CHANGED when the customer edited after the admin read it, and writes nothing", async () => {
    const admin = await staff(["admin"]);
    const { customer, review } = await customerReview();
    const seenAt = await seen(admin, review.id, "pending");
    // The customer's edit: still pending, with a later updated_at
    await getDb()
      .update(reviews)
      .set({ title: "Changed my mind", updatedAt: new Date(Date.now() + 1000) })
      .where(eq(reviews.id, review.id));
    const result = await approve(admin, review.id, seenAt);
    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ message: REVIEW_CHANGED }),
    });
    expect((await rowOf(review.id)).status).toBe("pending");
    expect(await auditsOf(review.id)).toHaveLength(0);
    expect(await notesOf(customer.userId)).toHaveLength(0);
  });

  it("is REVIEW_CHANGED when the photos changed after the admin read it", async () => {
    const admin = await staff(["admin"]);
    const { review } = await customerReview();
    const kept = await makeFile({ reviewId: review.id });
    const seenAt = await seen(admin, review.id, "pending");
    // The customer adds a photo: files change, the review row doesn't
    const added = await makeFile({ reviewId: review.id });
    const late = await approve(admin, review.id, seenAt, randomUUID(), [kept.id]);
    expect(late.ok === false && late.error.message).toBe(REVIEW_CHANGED);
    expect((await rowOf(review.id)).status).toBe("pending");
    // A removed photo is a change too; the set as it is now goes through
    await getDb().update(files).set({ status: "deleted" }).where(eq(files.id, kept.id));
    const both = [kept.id, added.id];
    const stale = await reject(
      admin,
      review.id,
      seenAt,
      "pending",
      "offensive",
      randomUUID(),
      both,
    );
    expect(stale.ok === false && stale.error.message).toBe(REVIEW_CHANGED);
    expect((await approve(admin, review.id, seenAt, randomUUID(), [added.id])).ok).toBe(true);
  });

  it("is REVIEW_CHANGED when another admin decided first", async () => {
    const first = await staff(["admin"]);
    const second = await staff(["admin"], { displayName: "Ola Smith" });
    const { customer, review } = await customerReview();
    const seenAt = await seen(second, review.id, "pending");
    expect((await approve(first, review.id, seenAt)).ok).toBe(true);
    const late = await reject(second, review.id, seenAt, "pending");
    expect(late.ok).toBe(false);
    expect(await auditsOf(review.id)).toHaveLength(1);
    expect(await notesOf(customer.userId)).toHaveLength(1);
  });

  it("is REVIEW_CHANGED for a decision that changes nothing", async () => {
    const admin = await staff(["admin"]);
    const { review } = await customerReview({ status: "published" });
    const seenAt = await seen(admin, review.id, "published");
    const again = await approve(admin, review.id, seenAt);
    expect(again.ok === false && again.error.message).toBe(REVIEW_CHANGED);
    const wrongFrom = await reject(admin, review.id, seenAt, "pending");
    expect(wrongFrom.ok === false && wrongFrom.error.message).toBe(REVIEW_CHANGED);
  });

  it("gives the same answer to the same key twice, with one audit row and one notification", async () => {
    const admin = await staff(["admin"]);
    const { customer, review } = await customerReview();
    const seenAt = await seen(admin, review.id, "pending");
    const key = randomUUID();
    const one = await approve(admin, review.id, seenAt, key);
    const two = await approve(admin, review.id, seenAt, key);
    expect(two).toEqual(one);
    expect(await auditsOf(review.id)).toHaveLength(1);
    expect(await notesOf(customer.userId)).toHaveLength(1);
  });
});

describe("who may moderate", () => {
  it("refuses an admin their own review, from both writes and the photo link", async () => {
    const customer = await makeCustomer();
    const member = await makeStaff({ roles: ["admin"], userId: customer.userId });
    const admin = (await resolveActor(getDb(), member.userId, {
      twoFactorVerifiedAt: new Date(),
    }))!;
    const policy = await makePolicy({ customerId: customer.id });
    const review = await makeReview({ policyId: policy.id, customerId: customer.id });
    const photo = await makeFile({ reviewId: review.id });
    const at = (await rowOf(review.id)).updatedAt.toISOString();
    await expect(approve(admin, review.id, at)).rejects.toMatchObject({
      code: "CONFLICT_OF_INTEREST",
    });
    await expect(reject(admin, review.id, at, "pending")).rejects.toMatchObject({
      code: "CONFLICT_OF_INTEREST",
    });
    await expect(staffGetReviewPhotoUrl(admin, { fileId: photo.id })).rejects.toMatchObject({
      code: "CONFLICT_OF_INTEREST",
    });
  });

  it("refuses a customer and a claims handler both writes", async () => {
    const { customer, review } = await customerReview();
    const asCustomer = (await resolveActor(getDb(), customer.userId))!;
    const handler = await staff(["claims_handler"]);
    const at = (await rowOf(review.id)).updatedAt.toISOString();
    for (const actor of [asCustomer, handler]) {
      await expect(approve(actor, review.id, at)).rejects.toBeInstanceOf(AuthzError);
      await expect(reject(actor, review.id, at, "pending")).rejects.toBeInstanceOf(AuthzError);
    }
    expect((await rowOf(review.id)).status).toBe("pending");
  });
});

describe("staffListReviews", () => {
  it("pages by keyset with no repeats or gaps when every review shares a time", async () => {
    const admin = await staff(["admin"]);
    const at = new Date("2026-12-02T14:05:00.123Z");
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) ids.push((await makeReview({ updatedAt: at })).id);
    const first = await staffListReviews(admin, { status: "pending" });
    expect(first.reviews).toHaveLength(20);
    expect(first.next).not.toBeNull();
    const second = await staffListReviews(admin, { status: "pending", after: first.next! });
    expect(second.reviews).toHaveLength(5);
    expect(second.next).toBeNull();
    const seenIds = [...first.reviews, ...second.reviews].map((r) => r.id);
    expect(new Set(seenIds).size).toBe(25);
    expect([...seenIds].sort()).toEqual([...ids].sort());
  });

  it("orders Waiting oldest first, Published and Rejected newest first", async () => {
    const admin = await staff(["admin"]);
    const day = (d: number) => new Date(`2026-12-0${d}T10:00:00Z`);
    const old = await makeReview({ updatedAt: day(1) });
    const recent = await makeReview({ updatedAt: day(2) });
    const pubOld = await makeReview({ status: "published", publishedAt: day(1) });
    const pubNew = await makeReview({ status: "published", publishedAt: day(3) });
    const rejOld = await makeReview({
      status: "rejected",
      moderationReason: "offensive",
      moderatedAt: day(1),
    });
    const rejNew = await makeReview({
      status: "rejected",
      moderationReason: "offensive",
      moderatedAt: day(4),
    });
    const ids = async (status: "pending" | "published" | "rejected") =>
      (await staffListReviews(admin, { status })).reviews.map((r) => r.id);
    expect(await ids("pending")).toEqual([old.id, recent.id]);
    expect(await ids("published")).toEqual([pubNew.id, pubOld.id]);
    expect(await ids("rejected")).toEqual([rejNew.id, rejOld.id]);
  });

  it("returns the card's fields: shown as, product, reference, reason and photo thumbs", async () => {
    const admin = await staff(["admin"]);
    const { policy, review } = await customerReview({
      status: "rejected",
      moderationReason: "unsuitable_photo",
      moderatedAt: new Date(),
      tags: ["claims"],
    });
    const photo = await makeFile({ reviewId: review.id });
    const [row] = (await staffListReviews(admin, { status: "rejected" })).reviews;
    expect(row).toMatchObject<Partial<ModerationReview>>({
      id: review.id,
      shownAs: "Jane C.",
      product: "car",
      reference: policy.reference,
      reason: "unsuitable_photo",
      tags: ["claims"],
    });
    expect(row!.photos).toEqual([{ id: photo.id, thumbUrl: expect.any(String) }]);
  });

  it("leaves out the admin's own reviews, and so do the counts", async () => {
    const customer = await makeCustomer();
    const member = await makeStaff({ roles: ["admin"], userId: customer.userId });
    const admin = (await resolveActor(getDb(), member.userId, {
      twoFactorVerifiedAt: new Date(),
    }))!;
    const policy = await makePolicy({ customerId: customer.id });
    await makeReview({ policyId: policy.id, customerId: customer.id });
    const other = await makeReview();
    await makeReview({ status: "published" });
    expect((await staffListReviews(admin, { status: "pending" })).reviews.map((r) => r.id)).toEqual(
      [other.id],
    );
    expect(await staffReviewCounts(admin, {})).toEqual({ pending: 1, published: 1, rejected: 0 });
  });
});

describe("photos still uploading (final review I1)", () => {
  it("a photo confirmed after the review was approved is refused, and never goes live", async () => {
    const admin = await staff(["admin"]);
    const { customer, review } = await customerReview();
    const uploading = await makeFile({ reviewId: review.id, status: "pending" });
    // The queue shows only ready photos, so the admin sees none here
    const [row] = (await staffListReviews(admin, { status: "pending" })).reviews;
    expect(row!.photos).toEqual([]);
    expect((await approve(admin, review.id, await seen(admin, review.id, "pending"))).ok).toBe(
      true,
    );
    const asCustomer = (await resolveActor(getDb(), customer.userId))!;
    const late = await confirmUpload(asCustomer, { input: { fileId: uploading.id } }, ctx);
    expect(late).toEqual({
      ok: false,
      error: expect.objectContaining({ message: UPLOAD_COPY.reviewClosed }),
    });
    const [file] = await getDb().select().from(files).where(eq(files.id, uploading.id));
    expect(file!.status).not.toBe("ready");
  });
});

describe("staffGetReviewPhotoUrl", () => {
  it("links a review photo, writes no audit row, and refuses a claim file", async () => {
    const admin = await staff(["admin"]);
    const { review } = await customerReview();
    const photo = await makeFile({ reviewId: review.id });
    const link = await staffGetReviewPhotoUrl(admin, { fileId: photo.id });
    expect(link).toMatchObject({ fileId: photo.id, url: expect.any(String) });
    expect(
      await getDb().select().from(auditLog).where(eq(auditLog.entityId, photo.id)),
    ).toHaveLength(0);
    const claimFile = await makeFile();
    await expect(staffGetReviewPhotoUrl(admin, { fileId: claimFile.id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("getStaffConsole", () => {
  it("gives an admin their name, initials, role and the pending count", async () => {
    const admin = await staff(["admin"]);
    await makeReview();
    expect(await getStaffConsole(admin, {})).toEqual({
      displayName: "Rosa Alvarez",
      initials: "RA",
      roleLabel: "Admin",
      nav: {
        claims: { unassigned: 0, canAssign: true },
        referrals: { waiting: 0 },
        imports: {},
        reviews: { pending: 1 },
        staff: {},
        audit: {},
      },
    });
  });

  it("gives a claims handler no reviews entry", async () => {
    const handler = await staff(["claims_handler"], { displayName: "Sam" });
    expect(await getStaffConsole(handler, {})).toEqual({
      displayName: "Sam",
      initials: "S",
      roleLabel: "Claims handler",
      nav: {
        claims: { unassigned: 0, canAssign: false },
        referrals: { waiting: 0 },
        imports: null,
        reviews: null,
        staff: null,
        audit: null,
      },
    });
  });

  it("gives a data uploader Imports and nothing else (6.12)", async () => {
    const uploader = await staff(["data_uploader"], { displayName: "Nadia Brooks" });
    expect(await getStaffConsole(uploader, {})).toEqual({
      displayName: "Nadia Brooks",
      initials: "NB",
      roleLabel: "Data uploader",
      nav: {
        claims: null,
        referrals: null,
        imports: {},
        reviews: null,
        staff: null,
        audit: null,
      },
    });
  });

  it("is NOT_FOUND for a customer", async () => {
    const customer = await makeCustomer();
    const actor = (await resolveActor(getDb(), customer.userId))!;
    await expect(getStaffConsole(actor, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
