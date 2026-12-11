import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { parseReviewsSearch } from "./search";
import type {
  PublicReview,
  PublicReviewCursor,
  PublicReviewFilters,
  PublicReviewPage,
  PublicReviewSummary,
} from "./types";

// Public reads for /reviews and the landing page (6.9). No actor middleware: anyone may call
// these, so every input is re-parsed here and the reads return only what a visitor may see.

const cursorSchema = z.object({ at: z.iso.datetime(), id: z.uuid() });

const filtersOf = (input: unknown): PublicReviewFilters =>
  parseReviewsSearch(
    typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {},
  );

export const reviewsPageFn = createServerFn({ method: "GET" })
  .validator(filtersOf)
  .handler(async ({ data }): Promise<{ summary: PublicReviewSummary; page: PublicReviewPage }> => {
    const { publicReviewSummary, publicReviewList } = await import("#/server/public/reviews");
    const [summary, page] = await Promise.all([
      publicReviewSummary({ product: data.product }),
      publicReviewList(data),
    ]);
    return { summary, page };
  });

export const moreReviewsFn = createServerFn({ method: "GET" })
  .validator((input: { filters: PublicReviewFilters; after: PublicReviewCursor }) => ({
    filters: filtersOf(input?.filters),
    after: cursorSchema.parse(input?.after),
  }))
  .handler(async ({ data }): Promise<PublicReviewPage> => {
    const { publicReviewList } = await import("#/server/public/reviews");
    return publicReviewList(data.filters, data.after);
  });

export const landingReviewsFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ summary: PublicReviewSummary; latest: PublicReview[] }> => {
    const { publicReviewSummary, latestPublicReviews } = await import("#/server/public/reviews");
    const [summary, latest] = await Promise.all([publicReviewSummary({}), latestPublicReviews(3)]);
    return { summary, latest };
  },
);
