import type { PublicReview, PublicReviewPage, PublicReviewSummary } from "./types";

// The frames' reviews (356:14435)

export const summary: PublicReviewSummary = {
  count: 128,
  average: 4.2,
  stars: { 5: 71, 4: 30, 3: 12, 2: 8, 1: 7 },
  tags: [
    { tag: "claims", count: 34 },
    { tag: "price", count: 29 },
    { tag: "customer_service", count: 22 },
  ],
};

export const emptySummary: PublicReviewSummary = {
  count: 0,
  average: null,
  stars: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
  tags: [],
};

export function publicReview(over: Partial<PublicReview> = {}): PublicReview {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    shownAs: "Jane C.",
    product: "car",
    rating: 5,
    title: "Claim sorted in a week",
    body: "My car was hit while parked. I sent photos from my phone and had a decision in five days.",
    tags: ["claims", "customer_service"],
    publishedAt: new Date("2026-12-03T10:00:00Z"),
    photoIds: ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2"],
    ...over,
  };
}

export const tomsReview = publicReview({
  id: "00000000-0000-4000-8000-000000000002",
  shownAs: "Tom R.",
  product: "home",
  rating: 2,
  title: "Price went up at renewal",
  body: "Cover has been fine, but my renewal came in £60 higher with no claims.",
  tags: ["price", "renewal"],
  publishedAt: new Date("2026-12-02T10:00:00Z"),
  photoIds: [],
});

export const firstPage: PublicReviewPage = {
  reviews: [publicReview(), tomsReview],
  next: { at: "2026-12-02T10:00:00.000Z", id: tomsReview.id },
};
