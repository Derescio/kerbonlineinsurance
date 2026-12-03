import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { staffListReviewsFn, staffReviewCountsFn } from "#/features/staff/server";

// The review queue (6.8, decisions 1 and 3). A person without reviews.moderate (a claims handler)
// gets the console with the no-access card, not an error: the data layer refuses them anyway.
const search = z.object({
  status: z.enum(["pending", "published", "rejected"]).catch("pending").default("pending"),
});

export const Route = createFileRoute("/_staff/admin/reviews")({
  validateSearch: search,
  loaderDeps: ({ search: { status } }) => ({ status }),
  loader: async ({ context, deps: { status } }) => {
    if (!context.staffConsole.nav.reviews) return { noAccess: true as const, status };
    const [first, counts] = await Promise.all([
      staffListReviewsFn({ data: { status } }),
      staffReviewCountsFn(),
    ]);
    return { noAccess: false as const, status, first, counts };
  },
  head: () => ({ meta: [{ title: "Reviews · Kerb ops" }] }),
  component: ReviewsRoute,
});

function ReviewsRoute() {
  return <h1>Reviews</h1>;
}
