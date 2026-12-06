import { reviewTags, type ReviewTag } from "#/server/db/schema/values";

import {
  publicProducts,
  type PublicProduct,
  type PublicReviewFilters,
  type StarCount,
} from "./types";

// /reviews' URL: ?product=car|home&stars=1..5&tag=<tag> (6.9). A hand-edited value that isn't one
// of these is dropped, and the page shows as if it weren't there.

export function parseReviewsSearch(raw: Record<string, unknown>): PublicReviewFilters {
  const filters: PublicReviewFilters = {};
  if (publicProducts.includes(raw.product as PublicProduct)) {
    filters.product = raw.product as PublicProduct;
  }
  // TanStack's search parser gives `stars=4` as the number 4; a typed "4" is accepted too
  const stars =
    typeof raw.stars === "string" && /^\d$/.test(raw.stars) ? Number(raw.stars) : raw.stars;
  if (typeof stars === "number" && Number.isInteger(stars) && stars >= 1 && stars <= 5) {
    filters.stars = stars as StarCount;
  }
  if (reviewTags.includes(raw.tag as ReviewTag)) filters.tag = raw.tag as ReviewTag;
  return filters;
}

/** /reviews with these filters, in a fixed order, for links that work without JavaScript */
export function reviewsHref(filters: PublicReviewFilters): string {
  const params = new URLSearchParams();
  if (filters.product) params.set("product", filters.product);
  if (filters.stars) params.set("stars", String(filters.stars));
  if (filters.tag) params.set("tag", filters.tag);
  const query = params.toString();
  return query ? `/reviews?${query}` : "/reviews";
}
