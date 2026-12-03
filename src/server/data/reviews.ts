import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";

import { ALREADY_REVIEWED, reviewFields } from "#/features/reviews/schema";
import { shownAs } from "#/features/reviews/review-model";
import { rejected } from "#/lib/validation";
import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import { customers, files, policies, reviews } from "#/server/db/schema";
import type { PolicyStatus, ReviewStatus } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import { clientIp, getTurnstileVerifier, TURNSTILE_FAILED } from "#/server/security/turnstile";
import { getObjectStore } from "#/server/uploads/store";

import { defineRead, defineWrite } from "./define";
import { policyReference } from "./policies";
import { REVIEW_WRITE_RULE } from "./rate-limit-rules";
import { reviewSummaryColumns, type ReviewSummary } from "./review-rows";
import { claimPolicyLine } from "./summaries";

// A customer's own reviews (6.7). One per policy, by its holder, whatever the policy's status.
// Every save is pending: an edit of a published or rejected review goes back for checks
// (decision 5). The text is stored as typed (trimmed) and only ever shown as plain text. No audit
// row: customer content writes aren't audited; 6.8's moderation decision is.

export { ALREADY_REVIEWED } from "#/features/reviews/schema";

export type { ReviewSummary } from "./review-rows";

export type MyReview = ReviewSummary & {
  id: string;
  photos: { id: string; thumbUrl: string | null }[];
};

export interface ReviewPage {
  policy: {
    reference: string;
    product: "car" | "home";
    status: PolicyStatus;
    line: string;
    /** "Active since 12 Mar 2026" (Figma 319:10668) */
    startsOn: string;
  };
  /** How 6.9 will show the reviewer: "Jane C." */
  shownAs: string;
  review: MyReview | null;
}

export interface ReviewPrompt {
  reference: string;
  policyLine: string;
}

async function myPolicy(db: Db | Tx, actor: Actor, reference: string) {
  if (!actor.customerId) throw new AuthzError("NOT_FOUND");
  const [policy] = await db
    .select({
      id: policies.id,
      reference: policies.reference,
      product: policies.product,
      status: policies.status,
      quoteItemId: policies.quoteItemId,
      startsOn: policies.startsOn,
    })
    .from(policies)
    .where(and(eq(policies.reference, reference), eq(policies.customerId, actor.customerId)));
  if (!policy) throw new AuthzError("NOT_FOUND");
  return policy;
}

export const getMyReviewPage = defineRead(
  "signed_in",
  z.object({ reference: policyReference }),
  async (actor, { reference }, db): Promise<ReviewPage> => {
    const policy = await myPolicy(db, actor, reference);
    const [[customer], [review], line] = await Promise.all([
      db
        .select({ firstName: customers.firstName, lastName: customers.lastName })
        .from(customers)
        .where(eq(customers.id, actor.customerId!)),
      db
        .select({ id: reviews.id, ...reviewSummaryColumns })
        .from(reviews)
        .where(eq(reviews.policyId, policy.id)),
      claimPolicyLine(db, policy),
    ]);

    let mine: MyReview | null = null;
    if (review) {
      const store = getObjectStore();
      const photos = await db
        .select({ id: files.id, status: files.status, thumbKey: files.thumbKey })
        .from(files)
        .where(and(eq(files.reviewId, review.id), ne(files.status, "deleted")))
        .orderBy(asc(files.createdAt), asc(files.id));
      mine = {
        ...review,
        status: review.status as ReviewStatus,
        photos: await Promise.all(
          photos.map(async (p) => ({
            id: p.id,
            thumbUrl:
              p.status === "ready" && p.thumbKey ? await store.presignGet(p.thumbKey) : null,
          })),
        ),
      };
    }

    return {
      policy: {
        reference: policy.reference,
        product: policy.product as "car" | "home",
        status: policy.status as PolicyStatus,
        startsOn: policy.startsOn,
        line,
      },
      shownAs: shownAs(customer?.firstName ?? "", customer?.lastName ?? ""),
      review: mine,
    };
  },
);

/** The Overview's "Leave a review": the longest-held active policy with no review (decision 9) */
export const getMyReviewPrompt = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<ReviewPrompt | null> => {
    if (!actor.customerId) return null;
    const [policy] = await db
      .select({
        reference: policies.reference,
        quoteItemId: policies.quoteItemId,
        product: policies.product,
      })
      .from(policies)
      .leftJoin(reviews, eq(reviews.policyId, policies.id))
      .where(
        and(
          eq(policies.customerId, actor.customerId),
          eq(policies.status, "active"),
          isNull(reviews.id),
        ),
      )
      .orderBy(asc(policies.startsOn), asc(policies.createdAt))
      .limit(1);
    if (!policy) return null;
    return { reference: policy.reference, policyLine: await claimPolicyLine(db, policy) };
  },
);

// --- Writes ---

const reviewInput = reviewFields.extend({
  reference: policyReference,
  // Checked by Cloudflare in `before`, never stored
  turnstileToken: z.string().min(1).max(2048),
});

type ReviewInput = z.output<typeof reviewInput>;

/** The token changes on every widget refresh, so a retry with a new one is still a replay */
const withoutToken = ({ turnstileToken: _token, ...rest }: ReviewInput) => rest;

const writeOptions = (action: string) => ({
  idempotent: { action, hashPayload: withoutToken },
  limit: { action: "review.write", rule: REVIEW_WRITE_RULE },
  before: async (_actor: Actor, raw: { input: unknown }, ctx: { headers: Headers }) => {
    const token = (raw.input as { turnstileToken?: unknown }).turnstileToken;
    const passed =
      typeof token === "string" && (await getTurnstileVerifier()(token, clientIp(ctx.headers)));
    return passed
      ? null
      : {
          code: "VALIDATION" as const,
          message: TURNSTILE_FAILED,
          fields: { turnstileToken: TURNSTILE_FAILED },
        };
  },
});

const stored = (input: ReviewInput) => ({
  rating: input.rating,
  tags: input.tags,
  title: input.title,
  body: input.body,
});

export const submitMyReview = defineWrite(
  reviewInput,
  writeOptions("review.submit"),
  async (actor, input, tx) => {
    const policy = await myPolicy(tx, actor, input.reference);
    // Another tab may have sent one first: the unique policy_id turns this into no row
    const [row] = await tx
      .insert(reviews)
      .values({ policyId: policy.id, customerId: actor.customerId!, ...stored(input) })
      .onConflictDoNothing({ target: reviews.policyId })
      .returning({ id: reviews.id });
    if (!row) return rejected(ALREADY_REVIEWED);
    return { reviewId: row.id };
  },
);

export const updateMyReview = defineWrite(
  reviewInput,
  writeOptions("review.update"),
  async (actor, input, tx) => {
    const policy = await myPolicy(tx, actor, input.reference);
    const [row] = await tx
      .update(reviews)
      .set({
        ...stored(input),
        status: "pending",
        moderationReason: null,
        publishedAt: null,
        moderatedAt: null,
      })
      .where(and(eq(reviews.policyId, policy.id), eq(reviews.customerId, actor.customerId!)))
      .returning({ id: reviews.id });
    if (!row) throw new AuthzError("NOT_FOUND");
    return { reviewId: row.id };
  },
);
