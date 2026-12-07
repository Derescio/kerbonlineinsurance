# 6.9 Public reviews

**Status:** done (E2E passed locally on `dev`, 5 Dec 2026; preview checked by Damion, including a phone, 6 Dec 2026; merged in #134). Approved by Damion, 5 Dec 2026 (no replies; filters on the server; photos checked on every request). Figma drawn 5 Dec 2026 (frames below).
**Phase:** 06-account-claims

## Goal

Visitors read published customer reviews on a public **`/reviews`** page, and the landing page shows the real rating and a few recent reviews in place of "Reviews coming soon". Review photos are served from **`/media/r/:fileId`** while their review is published.

**Why** (Damion, 5 Dec 2026): a visitor should leave with
- **trust in the brand:** real, credible feedback, critical reviews included;
- **realistic expectations:** a balanced picture of strengths and trade-offs, not just a high average;
- **a clear next step:** buy, look into a product, or come back to a saved quote.

## Approaches

- **Replies from Kerb: not now** (Damion, 5 Dec 2026). Trust comes from showing every published review, low stars included, unhidden and unsorted-away. Replies would need a new column, a writer in the 6.8 console and a notice to the customer; they're out of 6.9 and no later slice is planned for them.
- **Filters in the URL, one page at a time from the server** (my call, Damion agreed 5 Dec 2026), as the audit log does. Sending every review to the browser and filtering there is simpler today but grows with every review.
- **Photos checked on every request, cached 5 minutes** (my call, Damion agreed 5 Dec 2026). The phase row's "long immutable caching" would keep a taken-down review's photos reachable from caches long after 6.8's takedown, which works against trust.

## What exists already

- **Reviews** ([reviews.ts](../../../src/server/db/schema/reviews.ts)): `rating` 1–5, `title`, `body`, `tags` (any of `price`, `buying_online`, `customer_service`, `making_changes`, `claims`, `renewal`, in that order), `status` (`pending`, `published`, `rejected`), `published_at`, `policy_id` (one review per policy), `customer_id`. The product comes from the policy (`car` or `home`; `business` is never sold).
- **Name:** `shownAs(first, last)` ([review-model.ts](../../../src/features/reviews/review-model.ts)) gives "Jane C." from `customers.first_name` and `last_name`. The 6.7 review page already promises "Shown as Jane C. · Verified Kerb demo customer".
- **Closure:** a closed account's reviews are deleted (4.7), so no review outlives its customer.
- **Photos:** `files` rows of kind `review_photo` with `review_id`, `status` (`ready` once checked), `object_key`, `thumb_key` (400 px), `mime`. They're private in R2; staff and owners see them through short-lived presigned links. The object store has no streaming read yet.
- **Takedown:** 6.8 moves a published review to `rejected` with a reason.
- **Caching:** `publicCacheHeaders()` ([cache.ts](../../../src/server/cache.ts)): `public, max-age=0, s-maxage=300, stale-while-revalidate=600`, from `PUBLIC_CACHE_SECONDS`. The landing page already uses it.
- **Landing** ([LandingPage.tsx](../../../src/features/landing/LandingPage.tsx)): Hero, then `TrustStrip` with its first stat "Reviews coming soon" (a placeholder kept for 6.9; a plan rule says nothing may look like a real score before real reviews exist), then insurance types, how it works, quick actions, closing CTA.
- **Quote routes:** `/quote/car`, `/quote/home`, `/quote/retrieve`. There is no `/help` or `/contact` page yet (the footer links to them).

## Decisions

1. **What's public:** reviews with `status = 'published'` only, newest first by `published_at`. Each shows:
   - "Jane C." and "Verified Kerb demo customer";
   - the product ("Car insurance", "Home insurance") and the published date ("3 Dec 2026");
   - the stars (the 6.7 `StarsShown`, with "4 out of 5 stars" for screen readers), the title, the text, the tags as labels ("Claims", "Price", …) and its photos (thumbnails that open the full photo).
   - Title and text are **plain text**: React escapes them, line breaks kept, no links or HTML. Nothing else about the customer is shown.
2. **`/reviews`** (under the public `_site` layout), top to bottom:
   - **Summary:** the average to one decimal ("4.2") with stars, "from 128 reviews", and "Every review here is from a verified Kerb demo customer. We publish low ratings too."
   - **Spread:** a bar per star, 5 to 1, with its count. Each bar is a link that filters by that star.
   - **Mentioned most:** each tag with its count, most mentioned first, as filter links ("Claims 34").
   - **Filters:** product (All, Car, Home), stars (Any, 5…1) and tag (Any, or one tag). The summary, spread and tag counts follow the product filter, so "Car" shows car reviews' average; the star and tag filters narrow only the list. *(My call: the numbers then answer "what's car insurance like?", while still showing every star.)*
   - **The list:** the first 10 reviews come with the page (so the CDN caches them). "Show more reviews" adds the next 10 below, through a public GET server function (keyset on `published_at`, `id`); the cursor stays out of the URL, so a shared link always opens on the newest. *(Builder check, my call: "show more" should keep what's already shown; the extra clicks reach the app, which is fine at this size.)* Low ratings are never sorted away: no "most helpful" or "highest first" sort. *(My call: newest first is the only order, so the page can't be read as hiding anything.)*
   - **Next step:** after the summary and again after the list:
     - with a product filter: "Get a car quote" (or home) to `/quote/car` (or `/quote/home`);
     - with none: "Get a quote" to `/quote`;
     - and a secondary "Retrieve a saved quote" to `/quote/retrieve`.
     *(My call: there's no help or contact page to link yet, so the second step is the saved quote.)*
   - **Empty:** no published reviews at all: "No reviews yet. Once customers share how Kerb went, they'll show here." and the quote button. A filter that matches nothing: "No reviews match these filters." with "Show all reviews".
3. **Filters live in the URL:** `?product=car|home&stars=1..5&tag=<tag>`. A value the page can't use is dropped, never an error page (as 6.8c).
4. **Landing page:**
   - **Trust strip:** "Reviews coming soon" becomes "4.2 ★ from 128 reviews" with the caption "From verified Kerb demo customers", linking to `/reviews`. With no published reviews it stays as it is today.
   - **Recent reviews:** a new section after the trust strip, "What customers say": the three most recent published reviews as cards (name, product, stars, title, the text cut to about 200 characters with "Read more on the reviews page"), and "See all reviews" to `/reviews`. No photos on the landing cards *(my call: keeps the landing page light)*. Hidden when there are none.
5. **Photos at `/media/r/:fileId`** (and `/media/r/:fileId/thumb` for the 400 px thumbnail):
   - Served only when the file is a `ready` `review_photo` whose review is `published`. Anything else, a missing file, a wrong kind, a pending or rejected review, answers **404** with no detail (as a missing page).
   - The bytes are **streamed** from R2 through the app, with the file's `mime` as `Content-Type`, `X-Content-Type-Options: nosniff`, and `Content-Disposition: inline`. R2 keys and presigned links never reach the page.
   - Cache: `public, max-age=300, s-maxage=300`. So a takedown stops a photo showing within 5 minutes.
   - The object store gains a streaming read (`getStream(key)`), in the R2 store and the memory store used in tests.
6. **Caching and freshness:** `/reviews` and the landing page use `publicCacheHeaders()`. A newly approved or taken-down review shows or goes within about 5 minutes. No cache purge on moderation *(my call: the 5-minute window is already the site's rule for public pages)*.
7. **Data:** `src/server/public/reviews.ts`, plain functions with **no sign-in**. Not in `src/server/data/`: `defineRead` only offers signed-in or permission access, and the permission suite requires one of those on everything there.
   - `publicReviewSummary({product?})` → `{ count, average, stars: {1..5: n}, tags: {tag: n} }` over published reviews;
   - `publicReviewList({product?, stars?, tag?, after?})` → `{ reviews, next }`, each review with `shownAs`, product, rating, title, body, tags, published date and photo ids;
   - `latestPublicReviews({limit: 3})` for the landing page.
   - They select only the columns above: never the customer id, policy id, email, or full surname.
   - An index on `reviews (status, published_at desc, id)` if the query plan shows a sort on `dev`; otherwise none. *(Builder's call, recorded in the notes.)*
8. **Not audited, not rate limited:** public reads of public content. The photo route is cached, so repeat requests mostly don't reach the app.
9. **SEO:** `/reviews` gets a title ("Customer reviews · Kerb") and a description. **No review structured data** (`AggregateRating`): Kerb is fictional, and search engines would show it as a real score *(my call, from the plan's fictional-brand rule)*.

## Production starts empty

Reviews are seeded only on `dev` (which also serves staging and previews), where about 85% of seeded reviews are published. Production gets none: its landing page keeps "Reviews coming soon" and `/reviews` shows "No reviews yet" until demo visitors write reviews and staff approve them. Seeding production would break the plan's rule against invented review scores. The preview check therefore sees seeded reviews that production won't have. *(Builder check.)*

## Not in 6.9

- Replies from Kerb (see Approaches).
- Sorting by rating, "helpful" votes, searching review text, a page per review.
- Showing review photos on the landing page.
- Purging caches on moderation.

## Figma

Drawn 5 Dec 2026 from [09-figma-brief.md](09-figma-brief.md), on High Fidelity Wireframes `32:15957`.

| Screen | Web 1440 | Tablet 768 | Mobile 390 |
|---|---|---|---|
| Reviews · All | `356:14435` | `356:14469` | `356:14473` |
| Reviews · Car | `356:14439` | | |
| Reviews · 2 stars | `356:14443` | | `356:14477` |
| Reviews · No matches | `356:14447` | | |
| Reviews · No reviews yet | `356:14451` | | |
| Reviews · Photo open | `356:14455` | | `356:14481` |
| Landing · Trust strip with rating | `356:14459` | | `356:14485` |
| Landing · What customers say | `356:14464` | | `356:14490` |

## In scope

- `src/server/public/reviews.ts` and its tests; the store's `getStream`; the `/media/r` route.
- The `/reviews` route and `src/features/reviews/public/` (summary, spread, tag counts, filters, list, empty states).
- The landing trust strip and "What customers say".
- The brief and `plan/figma.md` rows.

## Tests

| Kind | What |
|---|---|
| Integration | Only published reviews are counted or listed; pending and rejected never are. Summary: count, average to one decimal, star and tag counts, and all of them follow the product filter. List: newest first, 10 a page, the cursor gives the next page without gaps; star and tag filters; "Jane C." from the customer's name; no customer id, policy id or email in the answer. Latest three for the landing. A taken-down review drops out of all three |
| Integration | `/media/r`: a published review's ready photo streams with its type, `nosniff` and the 5-minute cache; the thumbnail too; a pending or rejected review's photo, a claim photo, an unknown id and a not-ready file all 404 |
| Component | Summary, spread bars and tag counts with their filter links; the list, a long review's line breaks, plain text (a title holding `<b>` shows the characters); "Show more reviews"; both empty states; the quote button follows the product filter; the landing trust strip with and without reviews; "What customers say" with three, and hidden with none |
| E2E | The phase plan's journey, "customer writes a review → admin approves it → it appears on `/reviews`", added to 6.8's `e2e/review-moderation.spec.ts`, which already writes and approves one: after the approval, `/reviews` filtered to its product and stars shows it; after the take-down, it's gone. axe on `/reviews` and the landing page at 390, 768 and 1440px *(builder check, my call: extending that spec rather than a second, slower one)* |

## Done when

- `/reviews` shows the published reviews with the average, the spread, the tag counts and the filters, and a next step.
- The landing page shows the real rating and the latest reviews, and stays as today with none.
- A review's photos are public while it's published and stop within 5 minutes of a takedown.
- Preview checked by Damion, including a phone.

## Notes from the build

- **Where the code is:**
  - Reads: `src/server/public/reviews.ts` (`publicReviewSummary`, `publicReviewList`, `latestPublicReviews`) and `src/server/public/review-photos.ts` (`reviewPhotoResponse`). `src/server/public/` may query the database (a lint override in `vite.config.ts`); it holds anonymous reads only, outside the permission suite.
  - UI: `src/features/reviews/public/` (`ReviewsPage`, `ReviewSummary`, `ReviewFilters`, `PublicReviewCard`, `PhotoDialog`, `NextStep`, `FilterLink`, `search.ts`, `copy.ts`, `server.ts`) and `src/features/landing/` (`TrustStrip`, `WhatCustomersSay`). Routes: `src/routes/_site/reviews.tsx`, `src/routes/media/r.$fileId.ts` and `r.$fileId.thumb.ts`.
  - `ObjectStore.getStream` streams an object from R2.
  - E2E: `e2e/public-reviews.spec.ts`; `e2e/review-moderation.spec.ts` gained the visitor's view.
- **No migration** (decision 7). On `dev` the list sorts about 200 rows in memory. Its sort key is the millisecond-truncated `published_at` that the cursor uses, which a plain `(status, published_at desc, id)` index can't serve. Revisit if published reviews reach the thousands.
- **Changed from the approved spec:**
  - The quote buttons go to `/quote?type=car|home`, as the landing's do. There is no `/quote/car` route.
  - The reads list car and home reviews only.
  - A product with no reviews keeps the filters and says "No reviews match these filters." "No reviews yet" shows only when nothing is published at all (checkpoint review 2).
  - Counts of one read "1 review", not "1 reviews".
  - **The frames win:** the line "From Kerb demo customers" sits under the score; the photo dialog is titled with the reviewer's name; the rating stat sits on the accent.
  - The landing frames' redrawn "Fast Claims" and "24/7 Support" stats are not built. They are outside 6.9, and "24/7" contradicts "7 days a week".
  - `Dialog` gained `closeLabel`, so the photo dialog's close button reads "Close photo".
  - **"What customers say" redrawn after Damion's first preview look (6 Dec 2026)**, departing from frames 356:14464 and 356:14490. One featured quote on the brand green with the other two beside it (stacked below 1024px). Each quote opens with its words; the stars, name and product close it. A single "See all N reviews" link replaces the three "Read more" links and the button. The featured quote is the highest rated of the three; the three themselves are still the newest.
  - `latestPublicReviews` skips a name already shown and a title and text already shown, looking back over the latest 50. Without this, one customer, or a run of E2E reviews on `dev`, filled the section.
  - The trust strip's rating tile is now the link: the score with drawn stars, and "N reviews from verified Kerb demo customers →" under it, with no underlined headline. Its link name is its visible text plus a screen-reader-only "out of 5" (axe's label-content-name-mismatch).
- **Photos are cached 5 minutes, not long and immutable** as the phase table first said. A take-down has to reach them within the window.
- **Checkpoint review 1** (no Critical or Important): it fixed listing a photo with no thumbnail (a broken image) and a tag repeated within one review counting twice.
- **Checkpoint review 2:** it fixed the dead end on an empty product filter. If the landing page's review read fails, the page still shows ("Reviews coming soon"). It also fixed the plural and the photo dialog's run-together description.
- **Final review** (no Critical): the landing page's fallback after a failed read is sent `no-store`, so the CDN doesn't keep "Reviews coming soon" once the database is back. The E2E now checks the full-size photo actually loads, and allows "1 review".
- **Deferred minors:**
  - The photo route doesn't check the product.
  - No `Range` support on photos.
  - Junk query keys get separate CDN entries.
  - A photo with no thumbnail is reachable at its full-size URL, though never listed.
  - A same-filters revalidation (e.g. back navigation) doesn't refresh an already-loaded list; a filter change does.
  - The anonymous server functions have no rate limit of their own; they share the CDN cache and the platform's limits.
  - Test gaps: ties within the same millisecond in the cursor, a `.x5` average, a review taken down after publishing in the photo test, and `R2ObjectStore.getStream`.
