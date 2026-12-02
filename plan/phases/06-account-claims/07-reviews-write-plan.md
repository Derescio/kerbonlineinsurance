# 6.7 Reviews, write Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A policyholder writes, and later edits, a review of one of their policies at `/account/policies/$reference/review`. A review has stars, tags, a title, text and up to 3 photos, and every save is `pending`. The Overview and the policy page each get a card that leads there and shows where the review stands.

**Architecture:**
- **Pure pieces first.** `src/features/reviews/schema.ts` holds the form's zod schema, limits and copy. `review-model.ts` holds the status line and the "Shown as" name. Both are unit-tested.
- **Data layer:**
  - `src/server/data/reviews.ts` has the reads (`getMyReviewPage`, `getMyReviewPrompt`) and the writes (`submitMyReview`, `updateMyReview`) on `defineWrite`.
  - Turnstile is checked in the writes' `before` hook through a swappable verifier in `src/server/security/turnstile.ts`.
  - `getMyPolicy` gains the review summary.
- **Server functions** are in `src/features/reviews/server.ts`. The page is `ReviewPage` with `ReviewForm`, `StarRating`, `TagPicker`, `ReviewPhotos` and `ReviewThanks`. Photo changes are staged and sent after the review saves, through 4.10's `uploadFile` and `deleteMyFile`.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [07-reviews-write.md](07-reviews-write.md). **Brief:** [07-figma-brief.md](07-figma-brief.md). The frames' node IDs get added to the spec's **Sources** once drawn.

## Global Constraints

**Branch and commits:**
- Branch `slice/6.7-reviews-write`, from `staging` (already made). The first commit carries the spec, the brief and this plan.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Order:** Tasks 1–4 need no frames. **Tasks 5–7 wait for the Figma frames.** If they aren't drawn when Task 4 is done, stop and say so.

**Local running:**
- Don't run browser tests or `vp build` while `vp dev` is up.
- After `tsr generate`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.
- **There is a migration (`0033`).** Never run `vp run db:migrate` without Damion's go-ahead: `dev` is also staging. The integration setup migrates the test database. Say so in the PR.
- Before pushing, run the browser project together: `vp test --project "component (chromium)"` (about 30 seconds). Shared components (headers, shells, layouts) import server functions lazily (`() => import(...)`).
- Before the E2E, check port 3000 for an old `vp dev`. Run your own server, and point Playwright at its port.

**Figma:** where a frame and this plan disagree on copy or layout, the frame wins. Record the difference in the spec's "Notes from the build".

**Values (from the spec, verbatim):**
- **Tags:** `reviewTags = ["price", "buying_online", "customer_service", "making_changes", "claims", "renewal"] as const`, labelled Price · Buying online · Customer service · Making changes · Claims · Renewal.
- **Rating:** 1–5, with words 1 Poor · 2 Fair · 3 Good · 4 Very good · 5 Excellent.
- **Title:** trimmed, 3–80 characters. **Body:** trimmed, 20–2,000 characters, line breaks kept.
- **Photos:** up to 3, from `KIND_LIMITS.review_photo`. Never restate the number: import it.
- **Writes:**
  - `submitMyReview`: `idempotent: { action: "review.submit", hashPayload: withoutToken }`.
  - `updateMyReview`: `idempotent: { action: "review.update", hashPayload: withoutToken }`.
  - Both use `limit: { action: "review.write", rule: REVIEW_WRITE_RULE }`, where `REVIEW_WRITE_RULE = { max: 10, windowSeconds: 3600 }` in `rate-limit-rules.ts`.
- **Turnstile:** `siteverify` at `https://challenges.cloudflare.com/turnstile/v0/siteverify`, with a 5,000 ms timeout. It fails closed.

**Copy, verbatim** (the frames may override):
- **Errors:**
  - "Choose a star rating."
  - "Add a title of at least 3 characters." / "Keep the title to 80 characters."
  - "Write at least 20 characters." / "Keep your review to 2,000 characters."
  - "Please complete the check and try again." (server Turnstile failure)
  - "Wait for the check above to finish, then try again." (sent before the widget gave a token)
  - "You've already reviewed this policy."
  - Rate limit: "You've sent a lot of reviews. Try again later."
- **Form:**
  - Heading: overline "Review · {reference}", title "How’s your car insurance?" / "How’s your home insurance?", then the policy line.
  - "Your rating"; "What’s your review about? (optional)"; "Give it a title"; "Your review"; "{n} / 2,000".
  - "Add up to 3 photos".
  - "Shown as {name} · Verified Kerb demo customer".
  - "We check every review before it appears on our site. Please don’t include your policy number, registration, address or contact details."
  - "Send review" / "Save changes"; "Saving sends it for checks again." (when editing a published review).
- **Photo failure:** "Your review is saved. {n} photo didn’t upload." ({n} photos didn’t upload when more than one), with "Try again".
- **Thanks:** "Thanks for your review"; "We check every review before it appears on our site. You can edit it from your policy page."; "Back to your policy"; "Back to overview".
- **Status lines:**
  - pending: "Waiting for checks" (info)
  - published: "Published {d MMM yyyy}" (success)
  - rejected: "Not published" (warning), with the reason, or "It didn’t meet our review guidelines."
- **Policy card:**
  - "Your review".
  - None: "How’s your cover going? Tell other customers." and "Leave a review".
  - "Edit review"; "Edit and resend"; "Editing sends it for checks again."
- **Overview card:** "How are we doing?"; "Tell other customers what it’s like to be insured with Kerb."; "Leave a review".

## Review Focus

1. **The customer presses Send twice, or the network drops after the server saved.** One review row is stored, and the retry returns the same `reviewId` with no new Turnstile check. Task 4 tests the replay. Task 5 tests that the key is kept across a failed send and rotated after "already reviewed".
2. **Another tab already sent a review for this policy.** The second Send gets "You've already reviewed this policy.", and the page reloads into the edit form instead of failing silently. Task 4 tests the refusal, and Task 5 the reload.
3. **Photos fail after the text saved.** The review exists as pending. The page keeps the form with the saved message, a retry uploads to the same review, and the button now updates instead of submitting. Task 6 tests this.
4. **A review edited after it was published still carries its old photos.** Removal works only once the update has made it pending, so the update must go first. Task 4 tests the server order, and Task 6 the client order.
5. **Title or text with HTML, or only spaces.** `<b>hi</b>` renders as those characters. "   " counts as empty after trimming, and 19 real characters plus spaces is still too short. Tasks 2 and 5 test this.

---

### Task 1: Tags in the database and the seed

**Files:**
- Modify: `src/server/db/schema/values.ts` (add `reviewTags`, `type ReviewTag`), `src/server/db/schema/reviews.ts` (add `tags` and its check), `scripts/seed/names.ts` (`REVIEW_TEXTS` entries gain `tags`), `scripts/seed/builders.ts` (`review()` writes `tags`)
- Create: `drizzle/0033_review_tags.sql` (generated, then reviewed)
- Test: `src/server/db/constraints.int.test.ts`, `scripts/seed/generate.test.ts`

**Interfaces:**
- Produces: `reviewTags`, `ReviewTag` (from `#/server/db/schema/values`); `reviews.tags: ReviewTag[]` (Drizzle `text().array().notNull().default(sql\`'{}'\`)`).

- [ ] **Step 1: Write the failing tests**
  - In `constraints.int.test.ts`: `it("refuses a review tag not on the list")`. Insert a review with `tags: ["speed"]` and expect a check violation (`reviews_tags_check`). Also `it("defaults tags to an empty list")`: insert without `tags` and read `[]`.
  - In `generate.test.ts`: `it("gives every seeded review known tags")`. Every `plan.reviews[i].tags` is a subset of `reviewTags`, and at least one has `claims`.
- [ ] **Step 2: Run them and see them fail:** `vp test run src/server/db/constraints.int.test.ts scripts/seed/generate.test.ts`.
- [ ] **Step 3: Add the column:** `tags` with check `reviews_tags_check`: `${t.tags} <@ array[...]::text[]`, built from `reviewTags` the way `oneOf` builds its list.
  - Run `vp run db:generate` and rename the file to `0033_review_tags.sql`. Read the SQL: one `ADD COLUMN ... DEFAULT '{}' NOT NULL` and one `ADD CONSTRAINT ... CHECK`. Nothing else.
- [ ] **Step 4: Tag each of the 16 `REVIEW_TEXTS`** by what its text talks about (0–3 tags each, at least one with `claims` and one with `price`), and pass them through `review()`.
- [ ] **Step 5: Run the tests above and `vp check`.** Expected: PASS.
- [ ] **Step 6: Commit** the spec, brief and plan first, as `docs(plan): 6.7 spec, Figma brief and implementation plan`. Then this task as `feat(reviews): tags column on reviews, limited to six, and tags on seeded reviews`.

### Task 2: The review schema, status line and "Shown as" name

**Files:**
- Create: `src/features/reviews/schema.ts`, `src/features/reviews/review-model.ts`, `src/features/reviews/review-model.test.ts`, `src/features/reviews/schema.test.ts`

**Interfaces:**
- Produces:
  - `TITLE_MIN = 3`, `TITLE_MAX = 80`, `BODY_MIN = 20`, `BODY_MAX = 2000`, and the error strings above as named constants (`RATING_REQUIRED`, `TITLE_SHORT`, `TITLE_LONG`, `BODY_SHORT`, `BODY_LONG`).
  - `reviewFields`: a zod object `{ rating: int 1–5, tags: ReviewTag[] (no duplicates, returned in reviewTags order), title, body }`, trimming before the length checks, with field messages keyed `rating`, `title`, `body`.
  - `REVIEW_TAG_LABELS: Record<ReviewTag, string>`; `RATING_WORDS: Record<1|2|3|4|5, string>`.
  - `shownAs(first: string, last: string): string`, giving "Jane C." (or "Jane" when the last name is empty or blank).
  - `reviewStatusLine(r: { status: ReviewStatus; publishedAt: Date | null; moderationReason: string | null }): { label: string; tone: "info" | "success" | "warning"; detail: string | null }`. The published date is London `d MMM yyyy` through the existing `longDay` helper.

- [ ] **Step 1: Write failing tests**
  - `schema.test.ts`: rating 0 and 6 refused with `RATING_REQUIRED`, 1 and 5 kept; title lengths 2, 3, 80 and 81 after trimming (`"  ab  "` is 2); body lengths 19, 20, 2,000 and 2,001, where `"x".repeat(19) + "     "` is refused; tags `["speed"]` refused; `["claims", "price"]` returns `["price", "claims"]`; a duplicate is refused; `[]` is kept.
  - `review-model.test.ts`: `shownAs("Jane", "Carter") === "Jane C."`; `shownAs("Cher", "") === "Cher"`. Status lines for pending, published (6 Oct 2026 → "Published 6 Oct 2026") and rejected, with and without a reason.
- [ ] **Step 2: Run them:** `vp test run src/features/reviews`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement both modules.** `schema.ts` imports nothing server-side except `reviewTags` from `values.ts`, which is plain data.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(reviews): review fields, tag labels, status line and display name`.

### Task 3: Turnstile on the server

**Files:**
- Create: `src/server/security/turnstile.ts`, `src/server/security/turnstile.test.ts`

**Interfaces:**
- Produces:
  - `type TurnstileVerifier = (token: string, remoteIp: string | null) => Promise<boolean>`.
  - `verifyTurnstile: TurnstileVerifier` (the real one: `fetch` POST form `secret`, `response`, `remoteip`, with `AbortSignal.timeout(5000)`, true only on a 200 with `success: true`; reads `getAuthEnv().TURNSTILE_SECRET_KEY`).
  - `getTurnstileVerifier(): TurnstileVerifier`, `setTurnstileVerifier(v: TurnstileVerifier | null): void` (null restores the real one; for tests, like `setObjectStore`).
  - `clientIp(headers: Headers): string | null`, giving the first of `x-forwarded-for`, else null.
  - `TURNSTILE_FAILED = "Please complete the check and try again."`

- [ ] **Step 1: Write failing tests** with `vi.stubGlobal("fetch", …)`: `success: true` → true; `success: false` → false; a 500 → false; a rejected fetch → false; a fetch that never settles with fake timers advanced 5,000 ms → false. Also check that the body carries the secret, the token and the IP.
- [ ] **Step 2: Run** `vp test run src/server/security`. Expected: FAIL.
- [ ] **Step 3: Implement.** No exception escapes `verifyTurnstile`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(security): server-side Turnstile check that fails closed`.

### Task 4: The data layer for reviews

**Files:**
- Create: `src/server/data/reviews.ts`, `src/server/data/reviews.int.test.ts`
- Modify: `src/server/data/index.ts` (export), `src/server/data/rate-limit-rules.ts` (`REVIEW_WRITE_RULE`), `src/server/data/policies.ts` (`getMyPolicy` returns `review`), `src/server/data/permissions.int.test.ts` (rows for `getMyReviewPage`, `getMyReviewPrompt`), `src/test/world.ts` if a review fixture helps, `src/features/account/policy-detail.fixtures.ts` (`review: null`)

**Interfaces:**
- Consumes: `reviewFields`, `shownAs` (Task 2); `getTurnstileVerifier`, `clientIp`, `TURNSTILE_FAILED` (Task 3); `claimPolicyLine` (`summaries.ts`); `policyReference` (`policies.ts`).
- Produces:
  - `type ReviewSummary = { rating: number; tags: ReviewTag[]; title: string; body: string; status: ReviewStatus; moderationReason: string | null; publishedAt: Date | null }`
  - `type MyReview = ReviewSummary & { id: string; photos: { id: string; thumbUrl: string | null }[] }`
  - `type ReviewPage = { policy: { reference: string; product: "car" | "home"; status: PolicyStatus; line: string }; shownAs: string; review: MyReview | null }`
  - `getMyReviewPage({ reference }) → ReviewPage`. Another customer's policy, or a missing one, throws `NOT_FOUND`. Photos are the review's non-deleted `review_photo` files, oldest first, each with a `thumbUrl` presigned when ready (as `listMyClaimFiles` does).
  - `getMyReviewPrompt({}) → { reference: string; policyLine: string } | null`. The oldest `active` policy (by `starts_on`, then `created_at`) with no review, through a `left join reviews ... where reviews.id is null`.
  - `submitMyReview` and `updateMyReview`. The input is `reviewFields` plus `{ reference: policyReference, turnstileToken: z.string().min(1).max(2048) }`, and both return `WriteResult<{ reviewId: string }>`.
  - `PolicyDetail.review: ReviewSummary | null`.
  - Exported strings: `ALREADY_REVIEWED = "You've already reviewed this policy."`.

- [ ] **Step 1: Write failing integration tests** in `reviews.int.test.ts`. Follow `claim-messages.int.test.ts`'s setup, and put `setTurnstileVerifier(async () => pass)` in `beforeEach`.
  - `submitMyReview stores a trimmed pending review with tags in list order`.
  - `the same key twice stores one review and returns the same reviewId`.
  - `a replay passes when the limit is used up and the verifier now fails`.
  - `a second key for the same policy is refused with ALREADY_REVIEWED`. This uses `insert … on conflict (policy_id) do nothing returning id`, so there's no aborted transaction.
  - `another customer's policy is NOT_FOUND` (submit, update and the page read).
  - `a failed Turnstile check is refused with TURNSTILE_FAILED on field turnstileToken, and counts toward the limit`.
  - `the 11th write in an hour is RATE_LIMITED`. Submit and update share `review.write`.
  - `updateMyReview makes a published review pending and clears publishedAt and moderationReason`, and the same for a rejected one.
  - `updateMyReview with no review is NOT_FOUND`.
  - `a 4th photo is refused`. `createUpload` on a published review is refused with "This review can't take new photos.", and after `updateMyReview` it's accepted (MemoryObjectStore).
  - `getMyReviewPage returns the policy line, shownAs and only the customer's review and photos`.
  - `getMyReviewPrompt picks the oldest active policy without a review`; `is null when every active policy has one`; `ignores a cancelled policy without one`.
  - `getMyPolicy carries the review summary, or null`.
  - In the permission suite, add both reads to `cases`. The completeness test fails until you do.
- [ ] **Step 2: Run** `vp test run src/server/data/reviews.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `reviews.ts`.**
  - `before` reads `raw.input.turnstileToken` and calls the verifier with `clientIp(ctx.headers)`. On false it returns `{ code: "VALIDATION", message: TURNSTILE_FAILED, fields: { turnstileToken: TURNSTILE_FAILED } }`.
  - `withoutToken` drops `turnstileToken` from the hashed payload.
  - Update sets `status: "pending", moderationReason: null, publishedAt: null`.
  - Ownership: find the policy by `reference` and `customerId`, and throw `AuthzError("NOT_FOUND")` when missing.
- [ ] **Step 4: Add `review` to `getMyPolicy`** with one select on `reviews` by `policyId`, and `review: null` to the fixtures.
- [ ] **Step 5: Run** `vp test run src/server/data` and `vp check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(reviews): submit and edit a review with Turnstile, a rate limit and one row per policy; review on the policy read and the Overview prompt`.
- [ ] **Step 7: Checkpoint review** (Sonnet, one agent): the data layer and the Turnstile hook against the spec's decisions 1, 5 and 10. Fix Critical and Important findings, and list the minors for the PR.

### Task 5: The review page: route, form and thanks (needs the frames)

**Files:**
- Create: `src/routes/account_.policies_.$reference_.review.tsx`, `src/features/reviews/server.ts`, `src/features/reviews/ReviewPage.tsx`, `ReviewForm.tsx`, `StarRating.tsx`, `TagPicker.tsx`, `ReviewThanks.tsx`, `reviews.css`, `review-page.browser.test.tsx`, `review-page.fixtures.ts`
- Modify: `src/routeTree.gen.ts` (generated, plus the `Register` block)

**Interfaces:**
- Consumes: `ReviewPage`, `submitMyReview`, `updateMyReview` (Task 4); Task 2's schema and model; `Turnstile` (`#/features/auth/Turnstile`); `useIdempotencyKey`, `writeOutcome` (`#/lib/writes`).
- Produces:
  - `getMyReviewPageFn({ data: { reference } })` (GET, `private, no-store`, `notFound()` on `NOT_FOUND`).
  - `submitMyReviewFn` and `updateMyReviewFn` (POST, `{ input, idempotencyKey }`, `RateLimitError` → the rate-limit sentence as a failure, as 6.6's `sendMyClaimMessageFn` does).
  - `<ReviewPage page={ReviewPage} />`.
  - `<ReviewForm page onSaved(reviewId) photos={ReactNode} />`. Task 6 passes the photo section in.

- [ ] **Step 1: Write failing browser tests** with server functions mocked as in `claim-page-actions.browser.test.tsx`, and Turnstile mocked to call `onToken("t")`:
  - `rating is a radio group: arrows move, Home and End jump, each named "n stars"`.
  - `shows each field's message on Send with nothing filled in, and a summary at the top`.
  - `the counter shows "0 / 2,000" and the over-limit message past 2,000`.
  - `tags toggle with aria-pressed`.
  - `shows "Shown as Jane C. · Verified Kerb demo customer"`.
  - `Send before the check finishes shows the wait message`. Here the mock doesn't call `onToken`.
  - `Send calls submitMyReviewFn once with the tags in list order, then shows Thanks with focus on its heading`.
  - `a failed send keeps the key, and a retry sends the same key`.
  - `ALREADY_REVIEWED shows the message and reloads the page data` (`router.invalidate` called).
  - `editing a published review shows "Published 6 Oct 2026", "Saving sends it for checks again." and "Save changes", and calls updateMyReviewFn`.
  - `a <b>title</b> in an existing review renders as text`.
- [ ] **Step 2: Run** `vp test run src/features/reviews/review-page.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Build the route** (copy the policy route's `beforeLoad` and `headers`; title `Review · {reference} · Kerb`) **and the components to the frames.** `StarRating` is a `radiogroup` of five `radio` inputs styled as stars. `TagPicker` uses toggle buttons. Thanks replaces the form in place.
- [ ] **Step 4: Run `tsr generate`**, re-append `Register`, and run the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(reviews): the review page with stars, tags, title and text, sent with Turnstile, and a thank-you`.

### Task 6: Review photos, staged until Send (needs the frames)

**Files:**
- Create: `src/features/reviews/use-review-photos.ts`, `src/features/reviews/ReviewPhotos.tsx`, `src/features/reviews/review-photos.browser.test.tsx`
- Modify: `src/features/reviews/server.ts` (`reviewUploadDeps`, `removeReviewPhotoFn`), `ReviewForm.tsx` / `ReviewPage.tsx` (wire the photos in, and the saved-with-failure state)

**Interfaces:**
- Consumes: `uploadFile`, `xhrPut`, `UploadError` (`#/features/uploads/client`); `createUpload`, `confirmUpload`, `deleteMyFile` through new review server functions shaped like 6.5's `createClaimUploadFn` / `confirmClaimUploadFn` / `removeClaimFileFn`; `KIND_LIMITS.review_photo`.
- Produces: `useReviewPhotos(initial: MyReview["photos"])`, which returns:
  - `{ tiles, pick(files: File[]), markRemoved(id), unmark(id), pendingCount, flush(reviewId): Promise<{ failed: number }> }`;
  - `tiles` mixes stored photos (thumb), picked ones (object-URL preview) and their state `"stored" | "picked" | "uploading" | "failed" | "removing"`, with progress.
  - `flush` uploads the picked photos one at a time, then deletes the marked ones, and resolves with how many failed. A failed tile keeps its `File` so "Try again" re-runs `flush`.

- [ ] **Step 1: Write failing browser tests** with the deps mocked:
  - `picking a 4th photo is refused with the limit's sentence`.
  - `picked photos aren't uploaded until Send`.
  - `Send saves the review, then uploads each picked photo with the returned reviewId, then removes marked ones`. Assert the call order.
  - `one failed upload leaves "Your review is saved. 1 photo didn’t upload.", a Try again on the tile, and the button reads "Save changes"`.
  - `Try again uploads only the failed photo`.
  - `a stored photo marked for removal is deleted only after updateMyReviewFn succeeded`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the hook and `ReviewPhotos`**, reusing 6.5's `PhotoGrid` tile markup where it fits the frame. Revoke object URLs on unmount.
- [ ] **Step 4: Run** `vp test --project "component (chromium)"`. Expected: PASS, all files together.
- [ ] **Step 5: Commit** `feat(reviews): up to 3 photos on a review, sent after the review saves, with a retry`.

### Task 7: The policy page card and the Overview card (needs the frames)

**Files:**
- Create: `src/features/reviews/YourReviewCard.tsx`, `src/features/reviews/LeaveReviewCard.tsx`, `src/features/reviews/review-cards.browser.test.tsx`
- Modify: `src/features/account/PolicyDetailPage.tsx` (render `YourReviewCard` where the frame puts it), `src/features/account/Overview.tsx` (a `reviewPrompt` prop rendering `LeaveReviewCard`), `src/features/account/policies.ts` (`getMyReviewPromptFn`, server import inside the handler), `src/routes/account.tsx` (add it to the loader's `Promise.all`), `src/features/account/overview.fixtures.ts` and the Overview tests

**Interfaces:**
- Consumes: `PolicyDetail.review`, `getMyReviewPrompt` (Task 4); `reviewStatusLine`, `REVIEW_TAG_LABELS` (Task 2).
- Produces: `<YourReviewCard reference review={ReviewSummary | null} />` and `<LeaveReviewCard prompt={{ reference; policyLine }} />`, both linking to `/account/policies/{reference}/review`.

- [ ] **Step 1: Write failing browser tests:**
  - `YourReviewCard` in each of the four states, with its line, badge tone and action label. The text is cut to two lines with CSS, and the full text is still in the DOM. A rejected review with no reason shows the fallback.
  - The Overview shows `LeaveReviewCard` with "Volkswagen Golf · KR24 BXL" when there's a prompt, and no card when `reviewPrompt` is null.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement to the frames.** Update the existing Overview and policy-detail tests that count cards or headings.
- [ ] **Step 4: Run** `vp test --project "component (chromium)"` and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(reviews): "Your review" on the policy page and "Leave a review" on the Overview`.
- [ ] **Step 6: Checkpoint review** (Sonnet, one agent) on Tasks 5–7: copy against the frames, keyboard and screen-reader behaviour, and the photo order. Fix Critical and Important findings.

### Task 8: E2E, axe, docs and the PR

**Files:**
- Create: `e2e/reviews.spec.ts`
- Modify: `e2e/a11y.spec.ts` (the review page, empty, with errors and thanks; the Overview with the card), `plan/figma.md` (the 6.7 frame rows, and "Review UI (6.7)" removed from "Not in Figma yet"), the spec (Status, Sources node IDs, Notes from the build), `phase.md` 6.7 row → done, `build-plan.md` 6.7 box

- [ ] **Step 1: Write `reviews.spec.ts`:**
  - A new customer buys a car policy (`buy-policy.ts`). The Overview shows "Leave a review". They write a 4-star review with Price and Claims and one photo (made with `claims.spec.ts`'s `photo(page, name)` helper; move it to a shared module if both specs need it), waiting for `cf-turnstile-response` as `account-close.spec.ts` does. Then: Thanks → back to the Overview, where the card has gone → the policy page shows "Waiting for checks" → edit the title → "Save changes" → still pending.
  - A second test publishes that review through `e2e/db.ts` (a new `publishReview(email, reference)` helper that sets `status` and `published_at`). The policy page shows "Published", and Edit shows "Saving sends it for checks again."
- [ ] **Step 2: Run locally** against your own `vp dev` port with R2 and Cloudflare's test Turnstile keys. Apply `0033` to `dev` first only with Damion's go-ahead. Otherwise, ask for it here. Expected: PASS, with axe clean at 390, 768 and 1440px.
- [ ] **Step 3: Run the whole suite in the background** (`vp test`), then `vp check` and `vp build` (with `vp dev` stopped). Expected: PASS.
- [ ] **Step 4: Write the done-markers and notes:**
  - spec Status: done, plus the "E2E passed locally" date;
  - Notes from the build: the checkpoint findings and the deferred minors;
  - the `phase.md` row, the `build-plan.md` box and `figma.md`.
- [ ] **Step 5: Commit** `test(reviews): review journey E2E and axe; 6.7 marked done`.
- [ ] **Step 6: Final whole-branch review** (Sonnet, one agent), then fix what it finds.
- [ ] **Step 7: Push and open the PR** into `staging`, using `.github/pull_request_template.md` exactly (Slice, Done when, Preview, Checks). Its title is the spec's commit message. The body says migration `0033` must reach `dev` before the preview check, and ends with the Opsed trailer and the Claude Code line.
