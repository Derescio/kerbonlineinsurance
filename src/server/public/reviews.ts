import { and, asc, desc, eq, gte, inArray, isNotNull, sql, type SQL } from "drizzle-orm";

import { shownAs } from "#/features/reviews/review-model";
import {
  PUBLIC_PAGE_SIZE,
  publicProducts,
  type PublicProduct,
  type PublicReview,
  type PublicReviewCursor,
  type PublicReviewFilters,
  type PublicReviewPage,
  type PublicReviewSummary,
} from "#/features/reviews/public/types";
import { getDb } from "#/server/db/client";
import { customers, files, policies, reviews } from "#/server/db/schema";
import { reviewTags, type ReviewTag } from "#/server/db/schema/values";

// Published reviews as anyone may read them (6.9). No actor: these select only what a visitor may
// see (a first name and initial, the product, the review and its ready photos), never an id of a
// customer or policy, an email or a surname.

/** Times compared at millisecond precision, as 6.8: a JS Date has no microseconds */
const publishedMs = sql`date_trunc('milliseconds', ${reviews.publishedAt})`;

function where(
  filters: PublicReviewFilters,
  after?: PublicReviewCursor,
  minRating?: number,
): SQL | undefined {
  return and(
    minRating ? gte(reviews.rating, minRating) : undefined,
    eq(reviews.status, "published"),
    filters.product
      ? eq(policies.product, filters.product)
      : inArray(policies.product, [...publicProducts]),
    filters.stars ? eq(reviews.rating, filters.stars) : undefined,
    filters.tag ? sql`${filters.tag} = any(${reviews.tags})` : undefined,
    after
      ? sql`(${publishedMs}, ${reviews.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`
      : undefined,
  );
}

export async function publicReviewSummary(filters: {
  product?: PublicProduct;
}): Promise<PublicReviewSummary> {
  const db = getDb();
  const scope = where({ product: filters.product });
  const star = (n: number) => sql<number>`count(*) filter (where ${reviews.rating} = ${n})::int`;
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      average: sql<string | null>`round(avg(${reviews.rating})::numeric, 1)`,
      s1: star(1),
      s2: star(2),
      s3: star(3),
      s4: star(4),
      s5: star(5),
    })
    .from(reviews)
    .innerJoin(policies, eq(policies.id, reviews.policyId))
    .where(scope);
  const tagRows = await db
    .select({ tag: sql<string>`t.tag`, count: sql<number>`count(distinct ${reviews.id})::int` })
    .from(reviews)
    .innerJoin(policies, eq(policies.id, reviews.policyId))
    .innerJoin(sql`unnest(${reviews.tags}) as t(tag)`, sql`true`)
    .where(scope)
    .groupBy(sql`t.tag`);
  const order = (tag: string) => reviewTags.indexOf(tag as ReviewTag);
  return {
    count: row?.count ?? 0,
    average: row?.average == null ? null : Number(row.average),
    stars: { 1: row?.s1 ?? 0, 2: row?.s2 ?? 0, 3: row?.s3 ?? 0, 4: row?.s4 ?? 0, 5: row?.s5 ?? 0 },
    tags: tagRows
      .filter((t) => t.count > 0 && order(t.tag) >= 0)
      .sort((a, b) => b.count - a.count || order(a.tag) - order(b.tag))
      .map((t) => ({ tag: t.tag as ReviewTag, count: t.count })),
  };
}

async function listReviews(
  filters: PublicReviewFilters,
  limit: number,
  after?: PublicReviewCursor,
  minRating?: number,
) {
  const db = getDb();
  const rows = await db
    .select({
      id: reviews.id,
      rating: reviews.rating,
      title: reviews.title,
      body: reviews.body,
      tags: reviews.tags,
      publishedAt: reviews.publishedAt,
      product: policies.product,
      firstName: customers.firstName,
      lastName: customers.lastName,
      sortAt: sql<string>`to_char(${publishedMs} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    })
    .from(reviews)
    .innerJoin(policies, eq(policies.id, reviews.policyId))
    .innerJoin(customers, eq(customers.id, reviews.customerId))
    .where(where(filters, after, minRating))
    .orderBy(desc(publishedMs), desc(reviews.id))
    .limit(limit);

  const photos = new Map<string, string[]>();
  if (rows.length > 0) {
    const fileRows = await db
      .select({ id: files.id, reviewId: files.reviewId })
      .from(files)
      .where(
        and(
          inArray(
            files.reviewId,
            rows.map((r) => r.id),
          ),
          eq(files.kind, "review_photo"),
          eq(files.status, "ready"),
          // Cards show the thumbnail, so a photo with none would be a broken image
          isNotNull(files.thumbKey),
        ),
      )
      .orderBy(asc(files.createdAt), asc(files.id));
    for (const f of fileRows) photos.set(f.reviewId!, [...(photos.get(f.reviewId!) ?? []), f.id]);
  }

  return rows.map((r) => ({
    sortAt: r.sortAt,
    review: {
      id: r.id,
      shownAs: shownAs(r.firstName, r.lastName),
      product: r.product as PublicProduct,
      rating: r.rating,
      title: r.title,
      body: r.body,
      tags: r.tags as ReviewTag[],
      publishedAt: r.publishedAt!,
      photoIds: photos.get(r.id) ?? [],
    } satisfies PublicReview,
  }));
}

export async function publicReviewList(
  filters: PublicReviewFilters,
  after?: PublicReviewCursor,
): Promise<PublicReviewPage> {
  const rows = await listReviews(filters, PUBLIC_PAGE_SIZE + 1, after);
  const page = rows.slice(0, PUBLIC_PAGE_SIZE);
  const last = page.at(-1);
  return {
    reviews: page.map((r) => r.review),
    next: rows.length > PUBLIC_PAGE_SIZE && last ? { at: last.sortAt, id: last.review.id } : null,
  };
}

/** How far back the landing page looks for reviews from different people */
const LATEST_POOL = 50;

/** One per name shown and never the same text twice, newest first */
function distinct(rows: { review: PublicReview }[], limit: number): PublicReview[] {
  const seenNames = new Set<string>();
  const seenTexts = new Set<string>();
  const picked: PublicReview[] = [];
  for (const { review } of rows) {
    const text = `${review.title}
${review.body}`
      .trim()
      .toLowerCase();
    if (seenNames.has(review.shownAs) || seenTexts.has(text)) continue;
    seenNames.add(review.shownAs);
    seenTexts.add(text);
    picked.push(review);
    if (picked.length === limit) break;
  }
  return picked;
}

/**
 * The landing page's latest reviews: newest first, but one per name shown and never the same text
 * twice, so one customer (or a run of test reviews on dev) can't fill the section.
 */
export async function latestPublicReviews(limit: number): Promise<PublicReview[]> {
  return distinct(await listReviews({}, Math.max(limit, LATEST_POOL)), limit);
}

/**
 * Kerbie's two quotes under the review summary (7.4, decisions 5 and 27): published, 4 stars and
 * up, newest first, with the landing page's de-dupe. Only the panel shows them; the model never
 * reads a review's words.
 */
export async function topPublicQuotes(
  filter: { product?: PublicProduct },
  limit = 2,
): Promise<PublicReview[]> {
  return distinct(
    await listReviews({ product: filter.product }, Math.max(limit, LATEST_POOL), undefined, 4),
    limit,
  );
}
