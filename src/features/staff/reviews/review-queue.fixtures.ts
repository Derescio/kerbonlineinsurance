import type { ModerationReview, ReviewCounts } from "../types";

// The brief's sample reviews (08-figma-brief.md, "Sample data")

export function moderationReview(over: Partial<ModerationReview> = {}): ModerationReview {
  return {
    id: "019a0000-0000-7000-8000-000000000001",
    rating: 4,
    tags: ["price", "claims"],
    title: "Claim sorted fast",
    body: "Sent photos from my phone the same evening and had the payout within two weeks. Would have liked a call to explain the excess, but no complaints.",
    status: "pending",
    reason: null,
    shownAs: "Jane C.",
    product: "car",
    reference: "KRB-482913",
    createdAt: new Date("2026-12-02T14:05:00Z"),
    updatedAt: new Date("2026-12-02T14:05:00Z"),
    publishedAt: null,
    moderatedAt: null,
    photos: [
      { id: "019a0000-0000-7000-8000-0000000000p1", thumbUrl: "/thumb-1.webp" },
      { id: "019a0000-0000-7000-8000-0000000000p2", thumbUrl: "/thumb-2.webp" },
    ],
    ...over,
  };
}

export const tomsReview = moderationReview({
  id: "019a0000-0000-7000-8000-000000000002",
  rating: 2,
  tags: ["renewal"],
  title: "Renewal price jumped",
  body: "My renewal went up by a third with no claims. Got it down after a chat, but I shouldn’t have had to ask.",
  shownAs: "Tom O.",
  product: "home",
  reference: "KRB-511204",
  createdAt: new Date("2026-12-01T09:40:00Z"),
  updatedAt: new Date("2026-12-02T08:12:00Z"),
  photos: [],
});

export const counts: ReviewCounts = { pending: 12, published: 48, rejected: 3 };
