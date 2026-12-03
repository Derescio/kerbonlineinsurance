import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { RateLimitError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { files, policies, reviews } from "#/server/db/schema";
import { setTurnstileVerifier, TURNSTILE_FAILED } from "#/server/security/turnstile";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeCustomer, makePolicy } from "#/test/factories";

import { createUpload } from "./files";
import { getMyPolicy } from "./policies";
import {
  ALREADY_REVIEWED,
  getMyReviewPage,
  getMyReviewPrompt,
  submitMyReview,
  updateMyReview,
} from "./reviews";

// A customer's own reviews (6.7, decisions 1, 5, 6 and 10)

let turnstilePasses = true;
const verifier = vi.fn(async () => turnstilePasses);

afterAll(closeDb);
beforeEach(async () => {
  // rateLimitSubject reads its secret from the whole auth env
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  turnstilePasses = true;
  verifier.mockClear();
  setTurnstileVerifier(verifier);
  setObjectStore(new MemoryObjectStore());
  await truncateAll();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setTurnstileVerifier(null);
  setObjectStore(null);
});

const ctx = { headers: new Headers({ "x-forwarded-for": "203.0.113.9" }) };

async function policyholder(policy: Parameters<typeof makePolicy>[0] = {}) {
  const customer = await makeCustomer({ firstName: "Jane", lastName: "Carter" });
  const actor = (await resolveActor(getDb(), customer.userId))!;
  const held = await makePolicy({ customerId: customer.id, ...policy });
  return { actor, customer, policy: held };
}

const fields = {
  rating: 4,
  tags: ["claims", "price"],
  title: "  Claim sorted fast  ",
  body: "  Sent photos the same evening and had the payout in two weeks.  ",
  turnstileToken: "tok",
};

const submit = (actor: Actor, reference: string, over = {}, key = randomUUID()) =>
  submitMyReview(actor, { input: { ...fields, reference, ...over }, idempotencyKey: key }, ctx);

const update = (actor: Actor, reference: string, over = {}, key = randomUUID()) =>
  updateMyReview(actor, { input: { ...fields, reference, ...over }, idempotencyKey: key }, ctx);

const reviewOf = async (policyId: string) =>
  (await getDb().select().from(reviews).where(eq(reviews.policyId, policyId)))[0];

const photo = (reviewId: string) => ({
  kind: "review_photo" as const,
  parentId: reviewId,
  mime: "image/webp",
  sizeBytes: 1000,
  thumbSizeBytes: 100,
  width: 800,
  height: 600,
});

describe("submitMyReview", () => {
  it("stores a trimmed pending review with its tags in the list's order", async () => {
    const { actor, policy, customer } = await policyholder();
    const result = await submit(actor, policy.reference);
    expect(result.ok).toBe(true);
    const row = await reviewOf(policy.id);
    expect(row).toMatchObject({
      customerId: customer.id,
      rating: 4,
      tags: ["price", "claims"],
      title: "Claim sorted fast",
      body: "Sent photos the same evening and had the payout in two weeks.",
      status: "pending",
      publishedAt: null,
    });
    expect(result).toEqual({ ok: true, data: { reviewId: row!.id } });
    expect(verifier).toHaveBeenCalledWith("tok", "203.0.113.9");
  });

  it("the same key twice stores one review and returns the same reviewId", async () => {
    const { actor, policy } = await policyholder();
    const key = randomUUID();
    const first = await submit(actor, policy.reference, {}, key);
    const second = await submit(actor, policy.reference, { turnstileToken: "fresh" }, key);
    expect(second).toEqual(first);
    expect(await getDb().select().from(reviews)).toHaveLength(1);
  });

  it("a replay passes when the limit is used up and the check would now fail", async () => {
    const { actor, policy } = await policyholder();
    const key = randomUUID();
    const first = await submit(actor, policy.reference, {}, key);
    for (let i = 0; i < 9; i++) await update(actor, policy.reference);
    turnstilePasses = false;
    expect(await submit(actor, policy.reference, {}, key)).toEqual(first);
  }, 30_000);

  it("a second review of the same policy is refused", async () => {
    const { actor, policy } = await policyholder();
    expect((await submit(actor, policy.reference)).ok).toBe(true);
    expect(await submit(actor, policy.reference)).toMatchObject({
      ok: false,
      error: { message: ALREADY_REVIEWED },
    });
    expect(await getDb().select().from(reviews)).toHaveLength(1);
  });

  it("another customer's policy is NOT_FOUND", async () => {
    const { policy } = await policyholder();
    const other = await policyholder();
    await expect(submit(other.actor, policy.reference)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("refuses a failed check on the Turnstile field, and counts it toward the limit", async () => {
    const { actor, policy } = await policyholder();
    turnstilePasses = false;
    for (let i = 0; i < 10; i++) {
      expect(await submit(actor, policy.reference)).toMatchObject({
        ok: false,
        error: { message: TURNSTILE_FAILED, fields: { turnstileToken: TURNSTILE_FAILED } },
      });
    }
    turnstilePasses = true;
    await expect(submit(actor, policy.reference)).rejects.toBeInstanceOf(RateLimitError);
    expect(await getDb().select().from(reviews)).toHaveLength(0);
  }, 30_000);

  it("refuses fields that break the rules", async () => {
    const { actor, policy } = await policyholder();
    const result = await submit(actor, policy.reference, { rating: 6, tags: ["speed"] });
    expect(result.ok).toBe(false);
    expect(verifier).not.toHaveBeenCalled();
  });
});

describe("updateMyReview", () => {
  it("makes a published review pending and clears its date and reason", async () => {
    const { actor, policy } = await policyholder();
    await submit(actor, policy.reference);
    await getDb()
      .update(reviews)
      .set({ status: "published", publishedAt: new Date(), moderatedAt: new Date() })
      .where(eq(reviews.policyId, policy.id));
    const result = await update(actor, policy.reference, { title: "Even better", tags: [] });
    expect(result.ok).toBe(true);
    expect(await reviewOf(policy.id)).toMatchObject({
      title: "Even better",
      tags: [],
      status: "pending",
      publishedAt: null,
      moderationReason: null,
      moderatedAt: null,
    });
  });

  it("makes a rejected review pending and clears its reason", async () => {
    const { actor, policy } = await policyholder();
    await submit(actor, policy.reference);
    await getDb()
      .update(reviews)
      .set({ status: "rejected", moderationReason: "personal_details", moderatedAt: new Date() })
      .where(eq(reviews.policyId, policy.id));
    await update(actor, policy.reference);
    expect(await reviewOf(policy.id)).toMatchObject({
      status: "pending",
      moderationReason: null,
      moderatedAt: null,
    });
  });

  it("is NOT_FOUND with no review, or on another customer's policy", async () => {
    const { actor, policy } = await policyholder();
    await expect(update(actor, policy.reference)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await submit(actor, policy.reference);
    const other = await policyholder();
    await expect(update(other.actor, policy.reference)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("the 11th write in an hour is refused, counting submits and updates together", async () => {
    const { actor, policy } = await policyholder();
    expect((await submit(actor, policy.reference)).ok).toBe(true);
    for (let i = 0; i < 9; i++) expect((await update(actor, policy.reference)).ok).toBe(true);
    await expect(update(actor, policy.reference)).rejects.toBeInstanceOf(RateLimitError);
  }, 30_000);
});

describe("review photos", () => {
  it("take up to 3, only while the review is pending; an update reopens a published one", async () => {
    const { actor, policy } = await policyholder();
    const submitted = await submit(actor, policy.reference);
    const reviewId = submitted.ok ? submitted.data.reviewId : "";
    const upload = () => createUpload(actor, { input: photo(reviewId) }, ctx);
    for (let i = 0; i < 3; i++) expect((await upload()).ok).toBe(true);
    expect(await upload()).toMatchObject({
      ok: false,
      error: { message: "This review already has 3 photos." },
    });

    await getDb().delete(files).where(eq(files.reviewId, reviewId));
    await getDb()
      .update(reviews)
      .set({ status: "published", publishedAt: new Date() })
      .where(eq(reviews.id, reviewId));
    expect(await upload()).toMatchObject({
      ok: false,
      error: { message: "This review can't take new photos." },
    });
    await update(actor, policy.reference);
    expect((await upload()).ok).toBe(true);
  });
});

describe("getMyReviewPage", () => {
  it("returns the policy line, shown-as name and nothing else before a review", async () => {
    const { actor, policy } = await policyholder({ startsOn: "2026-03-12" });
    const page = await getMyReviewPage(actor, { reference: policy.reference });
    expect(page).toMatchObject({
      policy: {
        reference: policy.reference,
        product: "car",
        status: "active",
        startsOn: "2026-03-12",
      },
      shownAs: "Jane C.",
      review: null,
    });
    expect(page.policy.line).toEqual(expect.any(String));
  });

  it("returns the customer's own review with its photos", async () => {
    const { actor, policy } = await policyholder();
    const submitted = await submit(actor, policy.reference);
    const reviewId = submitted.ok ? submitted.data.reviewId : "";
    await createUpload(actor, { input: photo(reviewId) }, ctx);
    const page = await getMyReviewPage(actor, { reference: policy.reference });
    expect(page.review).toMatchObject({
      id: reviewId,
      rating: 4,
      tags: ["price", "claims"],
      title: "Claim sorted fast",
      status: "pending",
      moderationReason: null,
      publishedAt: null,
    });
    expect(page.review!.photos).toEqual([{ id: expect.any(String), thumbUrl: null }]);
  });

  it("is NOT_FOUND on another customer's policy", async () => {
    const { policy } = await policyholder();
    const other = await policyholder();
    await expect(
      getMyReviewPage(other.actor, { reference: policy.reference }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("getMyReviewPrompt", () => {
  it("picks the longest-held active policy without a review", async () => {
    const { actor, customer, policy: newer } = await policyholder({ startsOn: "2026-06-01" });
    const older = await makePolicy({ customerId: customer.id, startsOn: "2026-02-01" });
    expect(await getMyReviewPrompt(actor, {})).toEqual({
      reference: older.reference,
      policyLine: expect.any(String),
    });
    await submit(actor, older.reference);
    expect((await getMyReviewPrompt(actor, {}))?.reference).toBe(newer.reference);
  });

  it("is null when every active policy has a review, ignoring a cancelled one without", async () => {
    const { actor, customer, policy } = await policyholder();
    await submit(actor, policy.reference);
    const cancelled = await makePolicy({ customerId: customer.id });
    await getDb()
      .update(policies)
      .set({ status: "cancelled", cancelledAt: new Date() })
      .where(eq(policies.id, cancelled.id));
    expect(await getMyReviewPrompt(actor, {})).toBeNull();
  });
});

describe("getMyPolicy", () => {
  it("carries the review summary, or null", async () => {
    const { actor, policy } = await policyholder();
    expect((await getMyPolicy(actor, { reference: policy.reference })).review).toBeNull();
    await submit(actor, policy.reference);
    expect((await getMyPolicy(actor, { reference: policy.reference })).review).toEqual({
      rating: 4,
      tags: ["price", "claims"],
      title: "Claim sorted fast",
      body: "Sent photos the same evening and had the payout in two weeks.",
      status: "pending",
      moderationReason: null,
      publishedAt: null,
    });
  });
});
