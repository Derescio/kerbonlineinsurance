# 6.9 Public reviews Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anyone can read published reviews at `/reviews` (average, spread, tags mentioned most, filters by product, stars and tag, a next step), the landing page shows the real rating and the three latest reviews, and review photos are served at `/media/r/:fileId` only while their review is published.

**Architecture:**
- **Data:** plain public reads in `src/server/public/reviews.ts` (not `src/server/data/`, whose permission suite requires a sign-in or permission). They select only what a visitor may see.
- **Photos:** `src/server/public/review-photos.ts` builds the `Response` for `/media/r/:fileId` and `/media/r/:fileId/thumb`, streamed from R2 through a new `ObjectStore.getStream`, checked against the review's status on every request, cached 5 minutes.
- **Pages:** GET server functions without the actor middleware feed the `/reviews` route (filters in the URL, first page in the cached HTML, "Show more reviews" appended client-side) and the landing route. Components live in `src/features/reviews/public/` and `src/features/landing/`, taking data as props.

**Tech Stack:** TanStack Start (file routes, server routes, server functions), Drizzle + Postgres, `@aws-sdk/client-s3`, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [09-public-reviews.md](09-public-reviews.md). **Brief:** [09-figma-brief.md](09-figma-brief.md). **Frames:** the spec's Figma table (`356:14435` to `356:14490`).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.9-public-reviews`, from `staging` after #133 (made, not pushed). The spec, brief, frame IDs and this plan go in the first commit.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- **No migration** unless Task 1's query plan on `dev` shows a sort (spec decision 7); then one index, `reviews (status, published_at desc, id)`, dedupe not needed (not unique).
- Don't run browser tests or `vp build` while `vp dev` is up. After `tsr generate`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.
- Before pushing, run the browser project together: `vp test --project "component (chromium)"`. Components import no server functions; routes pass data and calls in.
- Before the E2E, check port 3000; start `vp dev --port 3000 --strictPort` with Turnstile's test keys; `E2E_DATABASE_URL` from `.env.local`'s `DATABASE_URL_UNPOOLED` (single-quoted there).

**Figma:** where a frame and this plan disagree on copy or layout, the frame wins; record it in the spec's "Notes from the build". **Exception:** the landing frames redraw the other two trust stats ("Fast Claims", "24/7 Support" with icons). Those are out of 6.9's scope: only the first stat changes; the others stay as built.

**Values (from the spec, verbatim):**
- **Public means** `reviews.status = 'published'`; order `published_at desc, id desc`; **10** a page; landing shows the **3** latest.
- **Products:** `car`, `home` (from `policies.product` via `reviews.policy_id`); labels "Car insurance", "Home insurance".
- **Tags,** in this order: `price` "Price", `buying_online` "Buying online", `customer_service` "Customer service", `making_changes` "Making changes", `claims` "Claims", `renewal` "Renewal" (reuse the 6.7 labels).
- **Name:** `shownAs(first_name, last_name)` → "Jane C."; never the customer id, policy id, email or surname.
- **Average:** one decimal, `null` with no reviews.
- **The summary follows the product filter only;** the stars and tag filters narrow the list only.
- **URL:** `?product=car|home&stars=1..5&tag=<tag>`; an unusable value is dropped. No cursor in the URL.
- **Photos:** `ready` `review_photo` files of a `published` review; else 404 with no detail. Headers: `Content-Type` = `files.mime`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, `Cache-Control: public, max-age=300, s-maxage=300`.
- **Pages:** `/reviews` and `/` use `publicCacheHeaders()`. `/reviews` title "Customer reviews · Kerb", with a meta description. No `AggregateRating` structured data.

**Copy, verbatim** (the frames may override):
- `/reviews`: title "Customer reviews"; "{4.2}", "from {128} reviews", "Every review here is from a verified Kerb demo customer. We publish low ratings too."; "Ratings spread · all reviews" (with a product: "· car reviews" / "· home reviews"); "Mentioned most"; filters "Product" (All, Car, Home), "Stars" (Any, 5 stars … 1 star), "Tag" (Any, tag labels); "All reviews" (or "Car reviews", "Home reviews"); card: "Jane C.", "Verified Kerb demo customer", "Car insurance · 3 Dec 2026"; "Show more reviews".
- Next step: card "Ready when you are" with "Get a quote" (or "Get a car quote" / "Get a home quote") and "Retrieve a saved quote"; the same two buttons after the list.
- Empty: "No reviews yet. Once customers share how Kerb went, they’ll show here." with the quote button; "No reviews match these filters." with "Show all reviews".
- Photo dialog: "Jane C.", "Photo 1 of 2", "Verified Kerb demo customer", close button "Close photo"; image alt "Photo 1 of 2 from Jane C.’s review".
- Landing: trust stat "{4.2} ★ from {128} reviews" with caption "From verified Kerb demo customers", linking to `/reviews`; section "What customers say", cards with "Read more" (to `/reviews`) and "See all reviews".

## Review Focus

1. **A review taken down while cached.** Within 5 minutes it's gone from `/reviews`, the landing page and its photos; the photo route itself never serves it once rejected. Task 2 tests the route refuses a rejected review's photo; Task 1 tests every read drops it.
2. **Markup in a review.** A title or body holding `<b>`, `<script>` or a URL shows as typed and never becomes a link or HTML. Task 3 tests `<b>hi</b>` renders as text, with line breaks kept.
3. **A hand-edited `/reviews` URL** (`?stars=9`, `?product=business`, `?tag=nope`) drops the value and shows the page. Task 3 tests the route's search parsing.
4. **A review with deleted or not-ready photos.** It lists without them, and no broken image shows. Task 1 tests `photoIds` holds only `ready` files.
5. **No published reviews yet (production).** `/reviews` shows the "No reviews yet" card; the landing trust stat stays "Reviews coming soon" and "What customers say" is hidden. Tasks 3 and 4 test both.

---

### Task 1: Public review reads

**Files:**
- Create: `src/server/public/reviews.ts`, `src/server/public/reviews.int.test.ts`, `src/features/reviews/public/types.ts`

**Interfaces:**
- Produces (types, server-free, in `#/features/reviews/public/types`):
  - `type PublicProduct = "car" | "home"`.
  - `interface PublicReviewFilters { product?: PublicProduct; stars?: 1 | 2 | 3 | 4 | 5; tag?: ReviewTag }`.
  - `interface PublicReview { id: string; shownAs: string; product: PublicProduct; rating: number; title: string; body: string; tags: ReviewTag[]; publishedAt: Date; photoIds: string[] }`.
  - `interface PublicReviewSummary { count: number; average: number | null; stars: Record<1 | 2 | 3 | 4 | 5, number>; tags: { tag: ReviewTag; count: number }[] }` (tags with a count above 0, most first, ties in the tag list's order).
  - `interface PublicReviewCursor { at: string; id: string }` (`at` ISO, millisecond-truncated, as 6.8's `ReviewCursor`).
  - `interface PublicReviewPage { reviews: PublicReview[]; next: PublicReviewCursor | null }`.
- Produces (data, `#/server/public/reviews`, plain async functions using `getDb()`, no actor):
  - `publicReviewSummary(filters: { product?: PublicProduct }): Promise<PublicReviewSummary>`.
  - `publicReviewList(filters: PublicReviewFilters, after?: PublicReviewCursor): Promise<PublicReviewPage>` (10 a page).
  - `latestPublicReviews(limit: number): Promise<PublicReview[]>`.

- [ ] **Step 1: Write failing integration tests** (`buildWorld`/factories: customers with names, car and home policies, `makeReview`, `makeFile` of kind `review_photo`):
  - `counts and lists published reviews only (pending and rejected never)`;
  - `summary: count, average to one decimal, a count per star and tags most mentioned first`; `summary follows the product filter`; `an empty summary has count 0 and average null`;
  - `list: newest first by published_at, 10 a page, the cursor gives the next page with no gap or repeat` (23 reviews);
  - `list filters by product, stars and tag, combined`;
  - `each review shows "Jane C.", its product, and only ready photo ids` (one ready, one pending, one deleted file);
  - `nothing private leaves: no customer id, policy id or email in the answer` (`JSON.stringify` contains none);
  - `a review taken down (rejected) drops out of the summary, the list and the latest`;
  - `latestPublicReviews(3) gives the three newest`.
- [ ] **Step 2: Run** `vp test run src/server/public/reviews.int.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** with one query per read: `reviews` inner join `policies` (product) inner join `customers` (names); the summary uses `count`, `avg`, a per-star `count(*) filter`, and `unnest(tags)` grouped; photos in a second query `where review_id in (…) and kind = 'review_photo' and status = 'ready'` ordered by `created_at`. Round the average in SQL (`round(avg(rating)::numeric, 1)`), returned as a number.
- [ ] **Step 4: Run** the tests and `vp check`. Expected: PASS. Then on `dev` run `explain` for the list query (no filter, and product + stars); if it shows a `Sort` over `reviews`, add migration `reviews (status, published_at desc, id)` with `db:generate`, apply locally, and note it.
- [ ] **Step 5: Commit** the docs first: `docs(plan): 6.9 spec, Figma brief and implementation plan`. Then: `feat(reviews): public reads of published reviews: summary, spread, tags, pages and the latest three`.

### Task 2: Review photos at /media/r

**Files:**
- Modify: `src/server/uploads/store.ts`, `store-r2.ts`, `store-memory.ts`
- Create: `src/server/public/review-photos.ts`, `src/server/public/review-photos.int.test.ts`, `src/routes/media/r.$fileId.ts`, `src/routes/media/r.$fileId.thumb.ts`

**Interfaces:**
- Consumes: `files`, `reviews` tables; `getObjectStore`.
- Produces:
  - `ObjectStore.getStream(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number | null } | null>` (null when missing). R2: `GetObjectCommand` and `Body.transformToWebStream()`; memory: a stream over the stored bytes.
  - `reviewPhotoResponse(fileId: string, variant: "full" | "thumb"): Promise<Response>` in `#/server/public/review-photos`: 404 `new Response(null, { status: 404 })` for a non-uuid id, a missing file, a kind other than `review_photo`, a status other than `ready`, a review not `published`, a thumb with no `thumb_key`, or a missing object; else 200 with the Values' headers (`Content-Length` when known).
  - Routes `GET /media/r/$fileId` and `GET /media/r/$fileId/thumb` (server handlers, as `src/routes/api/policies.$reference.documents.$kind.ts`), each calling `reviewPhotoResponse` with a dynamic import.

- [ ] **Step 1: Write failing integration tests** with a `MemoryObjectStore` holding the bytes:
  - `streams a published review's ready photo with its type, nosniff, inline and the 5-minute cache`;
  - `streams the thumbnail from thumb_key`;
  - `404s, with no body, for: a pending review, a rejected review, a claim photo, a not-ready file, an unknown id, a non-uuid id, a thumb with no thumb_key, a missing object`.
- [ ] **Step 2: Run** `vp test run src/server/public/review-photos.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `getStream` (both stores, plus a unit test in the memory store's test if it has one) and `reviewPhotoResponse`; add the two route files; `tsr generate` and re-append `Register`.
- [ ] **Step 4: Run** `vp test run src/server/public src/server/uploads` and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(reviews): serve published reviews' photos at /media/r, checked on every request and cached five minutes`.
- [ ] **Step 6: Checkpoint review 1** (Sonnet, one agent) on Tasks 1–2: no private column leaves `reviews.ts`; the photo route can't serve anything but a published review's ready photo (ids, kinds, statuses); stream errors and R2 failures don't leak keys; Review Focus 1 and 4. Fix Critical and Important findings; list the minors for the PR.

### Task 3: The /reviews page

**Files:**
- Create:
  - `src/features/reviews/public/server.ts` (GET server functions, no actor middleware)
  - `src/features/reviews/public/search.ts` (+ `search.test.ts`)
  - `src/features/reviews/public/ReviewsPage.tsx`, `ReviewSummary.tsx`, `ReviewFilters.tsx`, `PublicReviewCard.tsx`, `PhotoDialog.tsx`, `NextStep.tsx`, `public-reviews.css`
  - `src/features/reviews/public/public-reviews.browser.test.tsx`, `public-reviews.fixtures.ts`
  - `src/routes/_site/reviews.tsx`
- Modify: `src/routeTree.gen.ts` (generated, plus `Register`)

**Interfaces:**
- Consumes: Task 1's reads and types; `StarsShown`; the 6.7 tag labels; `Dialog`, `Button`, `ButtonLink` (landing), `Select`.
- Produces:
  - `parseReviewsSearch(raw: Record<string, unknown>): PublicReviewFilters` (drops anything unusable; numbers from TanStack's parser accepted for `stars`).
  - Server functions: `reviewsPageFn({ data: PublicReviewFilters }) → { summary: PublicReviewSummary; page: PublicReviewPage }` and `moreReviewsFn({ data: { filters: PublicReviewFilters; after: PublicReviewCursor } }) → PublicReviewPage`, both GET.
  - `<ReviewsPage filters summary page loadMore={(after) => Promise<PublicReviewPage>} onFilter={(next: PublicReviewFilters) => void} />`.
  - Route: `validateSearch: parseReviewsSearch`, loader from `reviewsPageFn`, `headers: publicCacheHeaders()` via `createServerOnlyFn` (as `_site/index.tsx`), `head` with the title and description; `onFilter` navigates with the new search.
  - Photo `src`: `/media/r/{id}/thumb` for thumbnails, `/media/r/{id}` in the dialog.

- [ ] **Step 1: Write failing tests.**
  - `search.test.ts`: `keeps product, stars and tag`; `drops stars=9, product=business, tag=nope and stars="abc"`; `accepts stars as a number`.
  - `public-reviews.browser.test.tsx`:
    - `summary shows 4.2, from 128 reviews and the honesty line`; `the spread has a link per star with its count, setting stars`;
    - `Mentioned most lists tags with counts as links, setting tag`;
    - `the product tabs, stars and tag selects call onFilter, keeping the other filters`;
    - `a card shows Jane C., Verified Kerb demo customer, "Car insurance · 3 Dec 2026", stars, title, text, tags and thumbnails`;
    - `a title "<b>hi</b>" and a body with a line break render as text, the break kept`;
    - `a thumbnail opens the photo dialog with "Photo 1 of 2", next is reachable, Escape closes and focus returns`;
    - `Show more reviews appends the next page and hides when next is null`;
    - `the next step reads "Get a car quote" with product car, "Get a quote" without, and links /quote/car, /quote`;
    - `no reviews at all shows "No reviews yet…" with Get a quote and no summary`; `filters matching nothing show "No reviews match these filters." and Show all reviews`.
- [ ] **Step 2: Run** `vp test run src/features/reviews/public`. Expected: FAIL.
- [ ] **Step 3: Build the components to the frames** (`356:14435`, `356:14439`, `356:14443`, `356:14447`, `356:14451`, `356:14455`; tablet `356:14469`; mobile `356:14473`, `356:14477`, `356:14481`). Plain text only: `white-space: pre-line` for the body; never `dangerouslySetInnerHTML`.
- [ ] **Step 4: Add the server functions and the route**, then `tsr generate` and re-append `Register`.
- [ ] **Step 5: Run** `vp test --project "component (chromium)"` and `vp check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(reviews): a public /reviews page with the average, the spread, tags mentioned most, filters, photos and a next step`.

### Task 4: The landing page

**Files:**
- Modify: `src/features/landing/TrustStrip.tsx`, `LandingPage.tsx`, `landing.css`, `landing-parts.browser.test.tsx`, `src/routes/_site/index.tsx`, `src/features/reviews/public/server.ts`
- Create: `src/features/landing/WhatCustomersSay.tsx`

**Interfaces:**
- Consumes: Task 1's `publicReviewSummary`, `latestPublicReviews`; Task 3's `PublicReviewCard` is not reused (the landing card is shorter and has no photos).
- Produces:
  - `landingReviewsFn() → { summary: PublicReviewSummary; latest: PublicReview[] }` (GET, no middleware).
  - `<TrustStrip rating={{ average: number; count: number } | null} />`; `<WhatCustomersSay reviews={PublicReview[]} />` (renders nothing for none); `<LandingPage reviews={…} />`.
  - The landing route gains a loader from `landingReviewsFn`; headers stay `publicCacheHeaders()`.

- [ ] **Step 1: Write failing browser tests:** `the trust strip shows "4.2 ★ from 128 reviews" linking to /reviews with "From verified Kerb demo customers"`; `with no reviews it says "Reviews coming soon" as today`; `What customers say shows three cards, text cut with Read more to /reviews, and See all reviews`; `What customers say is absent with no reviews`.
- [ ] **Step 2: Run** `vp test run src/features/landing`. Expected: FAIL.
- [ ] **Step 3: Build to frames** `356:14459`, `356:14464`, `356:14485`, `356:14490` (the first stat only; see Global Constraints), and add the loader.
- [ ] **Step 4: Run** `vp test --project "component (chromium)"` and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(landing): the real review rating in the trust strip and the latest reviews under it`.
- [ ] **Step 6: Checkpoint review 2** (Sonnet, one agent) on Tasks 3–4: copy against the frames; plain-text rendering; the photo dialog's focus and Escape; filters and the URL; caching headers on both routes (no private data in a cached page); Review Focus 2, 3 and 5. Fix Critical and Important findings.

### Task 5: E2E, axe, plan edits and the PR

**Files:**
- Modify: `e2e/review-moderation.spec.ts`, the spec (Status, Notes from the build), `plan/phases/06-account-claims/phase.md` (6.9 row done; note photos cached 5 minutes, not immutable), `plan/build-plan.md` (6.9 box)
- Create: `e2e/public-reviews.spec.ts`

- [ ] **Step 1: Extend `review-moderation.spec.ts`** (the phase plan's journey): after the approval, a third, anonymous context opens `/reviews?product=car&stars=4` and finds the review by its title; after the take-down, the same URL no longer has it (`vp dev` has no CDN, so no 5-minute wait).
- [ ] **Step 2: Write `public-reviews.spec.ts`** (anonymous, no database writes): `/reviews` shows a summary and at least one review on `dev`; filter by Home and by 1 star through the UI; open a review's photo if one exists; the landing page shows the trust stat linking to `/reviews`. axe on `/reviews`, the photo dialog and `/` at 390, 768 and 1440px.
- [ ] **Step 3: Run both specs locally** against your own `vp dev`. Expected: PASS, axe clean.
- [ ] **Step 4: Run the suites in the background:** the browser project alone, `vp test run src/server`, then `vp check` and `vp build` with `vp dev` stopped. Expected: PASS.
- [ ] **Step 5: Write the done-markers and notes**, then commit `test(reviews): public reviews E2E, the moderation journey reaching /reviews, and axe; 6.9 marked done`.
- [ ] **Step 6: Final whole-branch review** (Sonnet, one agent), then fix what it finds.
- [ ] **Step 7: Push and open the PR** into `staging`, following `plan/git-workflow.md` and the PR template.
  - Title: "feat: a public /reviews page with the rating, spread and filters, the latest reviews on the landing page, and review photos served while published".
  - The body says production starts with no reviews (dev is seeded), and whether a migration was added.
  - It ends with the Opsed trailer and the Claude Code line.
