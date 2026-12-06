import { createFileRoute } from "@tanstack/react-router";
import { createServerOnlyFn } from "@tanstack/react-start";

import { LandingPage } from "#/features/landing/LandingPage";
import { landingReviewsFn } from "#/features/reviews/public/server";
import type { PublicReviewSummary } from "#/features/reviews/public/types";
import { publicCacheHeaders } from "#/server/cache";

// Vercel's CDN caches the landing HTML with its CSP header for PUBLIC_CACHE_SECONDS, so the
// function runs about once per window, not per visit (3.4, decision 1). Only pages with no user
// content get this. Server-only, because cache.ts reads the server env.
const EMPTY_SUMMARY: PublicReviewSummary = {
  count: 0,
  average: null,
  stars: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  tags: [],
};

const landingHeaders = createServerOnlyFn(() => publicCacheHeaders());

export const Route = createFileRoute("/_site/")({
  // A fallback after a failed read isn't cached, so the CDN doesn't keep it once the database is back
  headers: ({ loaderData }) =>
    loaderData?.fallback ? { "Cache-Control": "no-store" } : landingHeaders(),
  // The real rating and the three latest reviews (6.9): published reviews only, so still cacheable
  // If the read fails the page still shows, as before 6.9: "Reviews coming soon" and no reviews
  loader: () =>
    landingReviewsFn().then(
      (reviews) => ({ ...reviews, fallback: false }),
      (error: unknown) => {
        console.error("landing reviews: read failed", (error as Error).name);
        return { summary: EMPTY_SUMMARY, latest: [], fallback: true };
      },
    ),
  component: LandingRoute,
});

function LandingRoute() {
  return <LandingPage reviews={Route.useLoaderData()} />;
}
