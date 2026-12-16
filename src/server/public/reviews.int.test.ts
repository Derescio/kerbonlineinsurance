import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { reviews } from "#/server/db/schema";
import type { ReviewTag } from "#/server/db/schema/values";
import { truncateAll } from "#/test/db";
import { makeCustomer, makeFile, makePolicy, makeReview } from "#/test/factories";

import {
  latestPublicReviews,
  publicReviewList,
  publicReviewSummary,
  topPublicQuotes,
} from "./reviews";

// Published reviews as anyone reads them (6.9)

afterAll(closeDb);
beforeEach(truncateAll);

let clock = Date.parse("2026-11-01T09:00:00Z");

async function published(
  over: {
    product?: "car" | "home";
    rating?: number;
    tags?: ReviewTag[];
    status?: "published" | "pending" | "rejected";
    title?: string;
    firstName?: string;
  } = {},
) {
  const customer = await makeCustomer({ firstName: over.firstName ?? "Jane", lastName: "Carter" });
  const policy = await makePolicy({ customerId: customer.id, product: over.product ?? "car" });
  const status = over.status ?? "published";
  clock += 60_000;
  const review = await makeReview({
    policyId: policy.id,
    customerId: customer.id,
    rating: over.rating ?? 5,
    tags: over.tags ?? [],
    title: over.title ?? "Quick and clear",
    status,
    publishedAt: status === "published" ? new Date(clock) : null,
    moderationReason: status === "rejected" ? "offensive" : null,
  });
  return { customer, policy, review };
}

describe("public review reads", () => {
  it("counts and lists published reviews only (pending and rejected never)", async () => {
    const shown = await published();
    await published({ status: "pending" });
    await published({ status: "rejected" });
    expect((await publicReviewSummary({})).count).toBe(1);
    expect((await publicReviewList({})).reviews.map((r) => r.id)).toEqual([shown.review.id]);
    expect((await latestPublicReviews(3)).map((r) => r.id)).toEqual([shown.review.id]);
  });

  it("summary: count, average to one decimal, a count per star and tags most mentioned first", async () => {
    await published({ rating: 5, tags: ["price", "claims"] });
    await published({ rating: 4, tags: ["claims"] });
    await published({ rating: 4, tags: ["renewal"] });
    const summary = await publicReviewSummary({});
    expect(summary.count).toBe(3);
    expect(summary.average).toBe(4.3);
    expect(summary.stars).toEqual({ 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 });
    expect(summary.tags).toEqual([
      { tag: "claims", count: 2 },
      { tag: "price", count: 1 },
      { tag: "renewal", count: 1 },
    ]);
  });

  it("summary follows the product filter", async () => {
    await published({ product: "car", rating: 5 });
    await published({ product: "home", rating: 2 });
    const home = await publicReviewSummary({ product: "home" });
    expect(home.count).toBe(1);
    expect(home.average).toBe(2);
  });

  it("an empty summary has count 0 and average null", async () => {
    expect(await publicReviewSummary({})).toEqual({
      count: 0,
      average: null,
      stars: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      tags: [],
    });
  });

  it("list: newest first by published_at, 10 a page, the cursor gives the next page with no gap or repeat", async () => {
    const made = [];
    for (let i = 0; i < 23; i++) made.push((await published()).review.id);
    const newestFirst = made.reverse();
    const seen: string[] = [];
    let page = await publicReviewList({});
    expect(page.reviews).toHaveLength(10);
    seen.push(...page.reviews.map((r) => r.id));
    while (page.next) {
      // As the browser sends it back
      const after = JSON.parse(JSON.stringify(page.next)) as typeof page.next;
      page = await publicReviewList({}, after);
      seen.push(...page.reviews.map((r) => r.id));
    }
    expect(seen).toEqual(newestFirst);
  });

  it("list filters by product, stars and tag, combined", async () => {
    const match = await published({ product: "home", rating: 4, tags: ["claims"] });
    await published({ product: "car", rating: 4, tags: ["claims"] });
    await published({ product: "home", rating: 5, tags: ["claims"] });
    await published({ product: "home", rating: 4, tags: ["price"] });
    const page = await publicReviewList({ product: "home", stars: 4, tag: "claims" });
    expect(page.reviews.map((r) => r.id)).toEqual([match.review.id]);
    expect(page.next).toBeNull();
  });

  it('each review shows "Jane C.", its product, and only ready photo ids', async () => {
    const { review } = await published({ product: "home" });
    const ready = await makeFile({ reviewId: review.id });
    await makeFile({ reviewId: review.id, status: "pending" });
    await makeFile({ reviewId: review.id, status: "deleted" });
    const [shown] = (await publicReviewList({})).reviews;
    expect(shown).toMatchObject({ shownAs: "Jane C.", product: "home", photoIds: [ready.id] });
  });

  it("nothing private leaves: no customer id, policy id or email in the answer", async () => {
    const { customer, policy } = await published();
    const text = JSON.stringify([
      await publicReviewList({}),
      await latestPublicReviews(3),
      await publicReviewSummary({}),
    ]);
    expect(text).not.toContain(customer.id);
    expect(text).not.toContain(customer.userId);
    expect(text).not.toContain(policy.id);
    expect(text).not.toContain(policy.reference);
    expect(text).not.toContain("Carter");
    expect(text).not.toContain("@");
  });

  it("a review taken down (rejected) drops out of the summary, the list and the latest", async () => {
    const { review } = await published();
    await getDb()
      .update(reviews)
      .set({ status: "rejected", publishedAt: null, moderationReason: "offensive" })
      .where(eq(reviews.id, review.id));
    expect((await publicReviewSummary({})).count).toBe(0);
    expect((await publicReviewList({})).reviews).toEqual([]);
    expect(await latestPublicReviews(3)).toEqual([]);
  });

  it("latestPublicReviews(3) gives the three newest", async () => {
    const ids = [];
    for (const firstName of ["Ann", "Ben", "Cal", "Dee", "Eve"])
      ids.push((await published({ firstName, title: `From ${firstName}` })).review.id);
    expect((await latestPublicReviews(3)).map((r) => r.id)).toEqual(ids.slice(2).reverse());
  });

  it("latestPublicReviews skips a name already shown and text already shown", async () => {
    const ann = await published({ firstName: "Ann", title: "Fair price" });
    const ben = await published({ firstName: "Ben", title: "Quick claim" });
    const cal = await published({ firstName: "Cal", title: "Quick claim" }); // Ben's text, newer
    const annAgain = await published({ firstName: "Ann", title: "Renewed again" });
    const latest = (await latestPublicReviews(3)).map((r) => r.id);
    expect(latest).toEqual([annAgain.review.id, cal.review.id]);
    expect(latest).not.toContain(ben.review.id);
    expect(latest).not.toContain(ann.review.id);
  });
});

describe("topPublicQuotes (7.4, decision 27)", () => {
  it("is published, 4 stars and up, newest first", async () => {
    await published({ status: "pending", rating: 5, firstName: "Pen" });
    await published({ status: "rejected", rating: 5, firstName: "Rej" });
    const old = await published({ rating: 5, firstName: "Amy", title: "Old" });
    const mid = await published({ rating: 4, firstName: "Ben", title: "Mid" });
    await published({ rating: 3, firstName: "Cal", title: "Low" });
    const newest = await published({ rating: 5, firstName: "Dee", title: "New" });
    expect((await topPublicQuotes({})).map((r) => r.id)).toEqual([newest.review.id, mid.review.id]);
    expect((await topPublicQuotes({}, 3)).map((r) => r.id)).toContain(old.review.id);
  });

  it("filters by product", async () => {
    const home = await published({ product: "home", firstName: "Hal" });
    await published({ product: "car", firstName: "Cat" });
    expect((await topPublicQuotes({ product: "home" })).map((r) => r.id)).toEqual([home.review.id]);
  });

  it("de-dupes a repeated name and text", async () => {
    await published({ firstName: "Sam", title: "Same" });
    const second = await published({ firstName: "Sam", title: "Same" });
    const other = await published({ firstName: "Tia", title: "Other" });
    expect((await topPublicQuotes({})).map((r) => r.id)).toEqual([
      other.review.id,
      second.review.id,
    ]);
  });
});
