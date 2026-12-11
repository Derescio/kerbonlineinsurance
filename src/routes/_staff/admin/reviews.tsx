import { createFileRoute, useRouter } from "@tanstack/react-router";
import { z } from "zod";

import { NoReviewAccess } from "#/features/staff/reviews/NoReviewAccess";
import { ReviewQueue } from "#/features/staff/reviews/ReviewQueue";
import {
  staffApproveReviewFn,
  staffGetReviewPhotoUrlFn,
  staffListReviewsFn,
  staffRejectReviewFn,
  staffReviewCountsFn,
} from "#/features/staff/server";
import type { QueueActions } from "#/features/staff/types";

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

/** The queue's server calls, handed to the shared components */
const actions: QueueActions = {
  approve: (input, idempotencyKey) => staffApproveReviewFn({ data: { input, idempotencyKey } }),
  reject: (input, idempotencyKey) => staffRejectReviewFn({ data: { input, idempotencyKey } }),
  loadMore: (status, after) => staffListReviewsFn({ data: { status, after } }),
  photoUrl: (fileId) => staffGetReviewPhotoUrlFn({ data: { fileId } }),
};

function ReviewsRoute() {
  const loaded = Route.useLoaderData();
  const router = useRouter();
  if (loaded.noAccess) return <NoReviewAccess />;
  return (
    <ReviewQueue
      key={loaded.status}
      status={loaded.status}
      counts={loaded.counts}
      first={loaded.first}
      actions={actions}
      onChanged={() => void router.invalidate()}
    />
  );
}
