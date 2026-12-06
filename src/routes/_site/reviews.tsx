import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { createServerOnlyFn } from "@tanstack/react-start";

import { ReviewsPage } from "#/features/reviews/public/ReviewsPage";
import { parseReviewsSearch } from "#/features/reviews/public/search";
import { moreReviewsFn, reviewsPageFn } from "#/features/reviews/public/server";
import { publicCacheHeaders } from "#/server/cache";

// Published reviews, for anyone (6.9). Only published reviews and a first name with an initial
// are on it, so the CDN may cache it like the landing page; a take-down shows within the window.
const reviewsHeaders = createServerOnlyFn(() => publicCacheHeaders());

export const Route = createFileRoute("/_site/reviews")({
  validateSearch: parseReviewsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => reviewsPageFn({ data: deps }),
  headers: () => reviewsHeaders(),
  head: () => ({
    meta: [
      { title: "Customer reviews · Kerb" },
      {
        name: "description",
        content:
          "What Kerb demo customers say about car and home insurance: the average rating, every star rating and the latest reviews, low ones included.",
      },
    ],
  }),
  component: ReviewsRoute,
});

function ReviewsRoute() {
  const filters = Route.useSearch();
  const { summary, page } = Route.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <ReviewsPage
      // A fresh list, and "Show more" state, for each set of filters
      key={JSON.stringify(filters)}
      filters={filters}
      summary={summary}
      page={page}
      loadMore={(after) => moreReviewsFn({ data: { filters, after } })}
      onFilter={(next) => navigate({ search: next, resetScroll: false })}
    />
  );
}
