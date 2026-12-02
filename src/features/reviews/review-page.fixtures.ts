import type { MyReview, ReviewPage } from "#/server/data/reviews";

// The review page's sample data, as the 6.7 brief's (Figma 319:10662–319:10714)

export function myReview(over: Partial<MyReview> = {}): MyReview {
  return {
    id: "0193a000-0000-7000-8000-000000000001",
    rating: 4,
    tags: ["price", "claims"],
    title: "Claim sorted fast",
    body: "Someone reversed into me in a car park. I sent photos from my phone the same evening and had the payout within two weeks. Renewal price was fair too.",
    status: "pending",
    moderationReason: null,
    publishedAt: null,
    photos: [],
    ...over,
  };
}

export function reviewPage(review: MyReview | null = null): ReviewPage {
  return {
    policy: {
      reference: "KRB-482913",
      product: "car",
      status: "active",
      line: "Volkswagen Golf · KR24 BXL",
      startsOn: "2026-03-12",
    },
    shownAs: "Jane C.",
    review,
  };
}
