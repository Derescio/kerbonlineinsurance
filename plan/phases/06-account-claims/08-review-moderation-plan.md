# 6.8 Admin console and review moderation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin opens `/admin/reviews`, works through the Waiting, Published and Rejected tabs, and approves, rejects or takes down each review with a reason from a fixed list. Every decision writes an audit row and a bell notification for the customer, inside the new `StaffConsole` layout that 6.8b, 6.8c and 6.10–6.12 reuse.

**Architecture:**
- **Pure pieces first.** `reviewRejectReasons` (codes) in `values.ts` and their labels in `src/features/reviews/schema.ts`. Migration `0034` converts the old free text, then adds the check and `moderated_at`. The customer's status line maps a code to its label.
- **Data layer:** `src/server/data/review-moderation.ts` has the reads (`staffListReviews`, `staffReviewCounts`, `staffGetReviewPhotoUrl`, `getStaffConsole`) and the writes (`staffApproveReview`, `staffRejectReview`) on `defineWrite`. A write's stale check is one conditional `update … where`, with no read-then-write.
- **UI:** `src/features/staff/server.ts` holds the server functions. `StaffConsole` (sidebar, phone menu sheet) takes its data as props and imports no server functions. The `/_staff/admin` layout route's loader passes them in. The queue is `ReviewQueue` with `ModerationCard`, `ReasonDialog` and `PhotoDialog`.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [08-review-moderation.md](08-review-moderation.md). **Brief:** [08-figma-brief.md](08-figma-brief.md). **Frames:** the spec's Figma table (`338:11040` to `338:14345`).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.8-review-moderation`, from `staging` (already made, not pushed). The spec, brief and Figma IDs are already committed. The first commit of this plan carries the plan itself.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- Don't run browser tests or `vp build` while `vp dev` is up.
- After `tsr generate`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.
- **There is a migration (`0034`).** Never run `vp run db:migrate` without Damion's go-ahead: `dev` is also staging. The integration setup migrates the test database. Say so in the PR.
- Before pushing, run the browser project together: `vp test --project "component (chromium)"` (about 30 seconds). `StaffConsole` and the queue components import no server functions. Routes pass data and callbacks in.
- **Before the E2E, check port 3000.** R2's CORS allows only `localhost:3000`, so if it's busy, ask Damion to free it. Don't use 3001.

**Figma:** where a frame and this plan disagree on copy or layout, the frame wins. Record the difference in the spec's "Notes from the build".

**Values (from the spec, verbatim):**
- **Reasons:** `reviewRejectReasons = ["personal_details", "offensive", "not_about_kerb", "advertising", "unsuitable_photo"] as const`, labelled Contains personal details · Offensive language · Not about Kerb insurance · Advertising or spam · A photo isn’t suitable.
- **Page size:** 20. **Order:**
  - Waiting is `pending` by `updated_at` ascending (oldest first; an edit re-enters the queue at its edit time).
  - Published is by `published_at` descending.
  - Rejected is by `moderated_at` descending.
  - The tie-break is `id` in the same direction.
- **Writes:**
  - `staffApproveReview`: `idempotent: { action: "review.approve" }`.
  - `staffRejectReview`: `idempotent: { action: "review.reject" }`.
  - No rate limit.
  - **Allowed starting statuses:** Approve from `pending | rejected`, Reject from `pending`, Take down from `published`.
- **Audit:** `review.published` and `review.rejected`, entity type `review`, with `changes: { from, to, reason }` (`reason` is `null` on approve).
- **Notifications** (`type` `review.published` / `review.rejected`, `linkPath` `/account/policies/{reference}`):
  - Approved: "Your review is live" / "Thanks for reviewing your {car|home} insurance. It’s now on our site."
  - Rejected from pending: "Your review wasn’t published" / "Reason: {label}. You can edit it and send it again."
  - Taken down: "We’ve taken your review down" / the same body.

**Copy, verbatim** (the frames may override):
- **Console:** wordmark "kerb ops"; nav "Reviews" with the pending count; "{Name} · Admin" (role label: `admin` → "Admin", `claims_handler` → "Claims handler"); "Log out"; phone "Menu" / "Close"; date line `EEEE d MMMM yyyy` in London; page title "Reviews".
- **Tabs:** "Waiting", "Published", "Rejected", each with its count.
- **Card:**
  - "{Shown as} · {Car|Home} insurance · {reference}"
  - "Sent {d MMM yyyy, HH:mm}", plus " · Edited {d MMM yyyy, HH:mm}" when `updatedAt > createdAt`
  - "Published {d MMM yyyy}"
  - the reason label, then "Rejected {d MMM yyyy}"
  - badges "Waiting for checks" / "Published" / "Not published".
- **Buttons:** "Approve", "Reject", "Take down", "Show more", "Reload".
- **Dialogs:**
  - "Reject this review?" with "The customer sees the reason and can edit their review and send it again." and "Reject review".
  - "Take down this review?" with "It comes off our site. The customer sees the reason." and "Take down review".
  - Both have "Cancel" and the error "Choose a reason."
- **Photo dialog:** "Photo {n} of {total}", "Previous", "Next", "Close".
- **Feedback:**
  - toast "Review published" after an approve.
  - `REVIEW_CHANGED = "This review changed while you were looking. Reload to see it."`
- **Empty states:**
  - "No reviews waiting. New ones appear here as customers send them."
  - "No published reviews yet."
  - "No rejected reviews."
- **No access:** "You don’t have access to reviews."

## Review Focus

1. **The customer edits while the admin reads the card.** Approve must be refused with `REVIEW_CHANGED`, even though the status is still `pending`. Task 2 tests it through `updateMyReview` then approve with the old `updatedAt`.
2. **A never-edited review.** `updated_at` came from `defaultNow()` with microseconds, and the browser sends back milliseconds. Approve must still match. Task 2 tests a row inserted by SQL `now()` and approved with the `updatedAt` the list returned (after its JSON round trip, as an ISO string).
3. **Two admins act on one card.** Admin B, who saw `pending`, rejects after A approved. B gets `REVIEW_CHANGED`, with one audit row and one notification in total. Task 2 tests this.
4. **Paging across equal timestamps and microseconds.** "Show more" must never repeat or skip a review when several share a millisecond. Task 2 tests 25 rows with the same `updated_at`, read in two pages.
5. **"Edited" stays honest.** A decision moves `updated_at` (0002's watermark trigger; ruled during Task 2), so "Edited" shows on Waiting cards only. Task 2 asserts that `updatedAt` moves. Task 4 asserts no "Edited" line on a Published or Rejected card, and none on a Waiting card when the two times are equal.

---

### Task 1: Reason codes, migration 0034 and the customer's status line

**Files:**
- Modify:
  - `src/server/db/schema/values.ts` (`reviewRejectReasons`, `ReviewRejectReason`)
  - `src/server/db/schema/reviews.ts` (`moderatedAt`, `reviews_moderation_reason_check`)
  - `src/server/db/data-contract.ts` (`moderation_reason` and `moderated_at` → `keep`)
  - `src/features/reviews/schema.ts` (`REVIEW_REJECT_REASON_LABELS`, `reasonLabel`)
  - `src/features/reviews/review-model.ts` (the status line maps the code)
  - `src/server/data/reviews.ts` (`updateMyReview` also clears `moderatedAt`)
  - `scripts/seed/builders.ts` (code `personal_details`, and `moderatedAt` on published and rejected rows)
  - every existing test that writes free text into `moderationReason`: `reviews.int.test.ts:167,185`, `review-model.test.ts`, `review-cards.browser.test.tsx`, `review-page.browser.test.tsx`
- Create: `drizzle/0034_review_moderation.sql` (generated, then hand-edited)
- Test: `src/server/db/constraints.int.test.ts`, `src/features/reviews/review-model.test.ts`, `src/features/reviews/schema.test.ts`, `src/server/data/reviews.int.test.ts`

**Interfaces:**
- Produces:
  - `reviewRejectReasons` and `ReviewRejectReason` (from `#/server/db/schema/values`).
  - `reviews.moderatedAt: Date | null` (`timestamp({ withTimezone: true })`, no `$onUpdate`).
  - `REVIEW_REJECT_REASON_LABELS: Record<ReviewRejectReason, string>`.
  - `reasonLabel(code: string | null): string | null`, which returns null for null or an unknown code.

- [ ] **Step 1: Write failing tests**
  - `constraints.int.test.ts`: `it("refuses a moderation reason not on the list")`, where `moderationReason: "Contains personal details"` is a check violation (`reviews_moderation_reason_check`), and `"personal_details"` and `null` are accepted.
  - `schema.test.ts`: `reasonLabel("advertising") === "Advertising or spam"`, `reasonLabel("whatever") === null`, `reasonLabel(null) === null`; every code has a label.
  - `review-model.test.ts`: a rejected review with `"personal_details"` gives the detail "Contains personal details". With `"whatever"` or `null`, the detail is the guidelines fallback.
  - `reviews.int.test.ts`: `updateMyReview clears moderatedAt` (set `moderatedAt` on the row first). Replace the free-text reasons in the existing tests with codes.
- [ ] **Step 2: Run them and see them fail:** `vp test run src/server/db/constraints.int.test.ts src/features/reviews src/server/data/reviews.int.test.ts`.
- [ ] **Step 3: Add the column and the check** (`${t.moderationReason} is null or ` + `oneOf(...)`). Run `vp run db:generate`, rename the file to `0034_review_moderation.sql`, and put these statements **at the top, before the `ADD CONSTRAINT`**:
  ```sql
  UPDATE "reviews" SET "moderation_reason" = CASE WHEN "moderation_reason" = 'Contains personal details' THEN 'personal_details' ELSE NULL END WHERE "moderation_reason" IS NOT NULL;--> statement-breakpoint
  ```
  After the `ADD COLUMN "moderated_at"`, add:
  ```sql
  UPDATE "reviews" SET "moderated_at" = CASE "status" WHEN 'published' THEN "published_at" WHEN 'rejected' THEN "updated_at" END WHERE "status" <> 'pending';--> statement-breakpoint
  ```
  This backfill isn't in the spec. It keeps Rejected's keyset order free of nulls. Note it in "Notes from the build". The file holds nothing else.
- [ ] **Step 4: Implement** the labels, `reasonLabel`, the status-line mapping (`reasonLabel(code) ?? GUIDELINES_FALLBACK`), the `moderatedAt: null` in `updateMyReview`, the seed and the contract. Give the contract a comment: "codes from reviewRejectReasons (6.8), no free text".
- [ ] **Step 5: Run** the tests above, the data-contract test, the seed tests (`vp test run scripts/seed`) and `vp check`. Expected: PASS.
- [ ] **Step 6: Commit** the plan first, as `docs(plan): 6.8 implementation plan`. Then commit this task as `feat(reviews): rejection reasons as five fixed codes with migration 0034, moderated_at, and the customer's status line showing the reason's label`.

### Task 2: The moderation data layer

**Files:**
- Create: `src/server/data/review-moderation.ts`, `src/server/data/review-moderation.int.test.ts`
- Modify:
  - `src/server/data/index.ts` (export)
  - `src/server/audit/actions.ts` (`review.published` and `review.rejected`, entity type `review`)
  - `src/server/data/files.ts` (export `linkFor`)
  - `src/server/data/permissions.int.test.ts` (rows for the four reads)
  - `src/test/world.ts` (a review fixture: `records.reviewA` on `policyA`, and `records.adminReview` on the admin-customer's policy, if the world has one; otherwise make one)

**Interfaces:**
- Consumes: `shownAs` (`review-model.ts`); `reasonLabel`, `REVIEW_REJECT_REASON_LABELS` (Task 1); `notify` (`notification-rows.ts`); `audit`; `assertNoConflict`, `requirePermission`; `linkFor`, `getObjectStore`.
- Produces:
  - `type ModerationStatus = ReviewStatus`.
  - `interface ModerationReview { id; rating; tags: ReviewTag[]; title; body; status; reason: ReviewRejectReason | null; shownAs; product: "car" | "home"; reference; createdAt: Date; updatedAt: Date; publishedAt: Date | null; moderatedAt: Date | null; photos: { id: string; thumbUrl: string | null }[] }`.
  - `type ReviewCursor = { at: string; id: string }` (`at` is an ISO string truncated to milliseconds).
  - `staffListReviews({ status, after?: ReviewCursor }) → { reviews: ModerationReview[]; next: ReviewCursor | null }` (access `reviews.moderate`). Order and keyset on `date_trunc('milliseconds', col), id` with the Values' order. Own reviews (`customer_id = actor.customerId`) are left out, as `staffListReferrals` does.
  - `staffReviewCounts({}) → { pending: number; published: number; rejected: number }` (access `reviews.moderate`, own reviews left out).
  - `staffGetReviewPhotoUrl({ fileId }) → FileLink` (access `reviews.moderate`). It matches a `ready` `review_photo` only, with `assertNoConflict` on the review's customer, and is **not audited**.
  - `getStaffConsole({}) → { displayName: string; initials: string; roleLabel: string; nav: { reviews: { pending: number } | null } }` (access `signed_in`). It throws `NOT_FOUND` unless `actor.staff`, and `nav.reviews` is null without `reviews.moderate`.
  - `staffApproveReview`: input `{ reviewId: uuid, seenUpdatedAt: z.iso.datetime(), seenPhotoIds: uuid[] }` (the non-deleted photos the card showed), returning `WriteResult<{ reviewId: string; status: "published" }>`.
  - `staffRejectReview`: input `{ reviewId, seenUpdatedAt, seenPhotoIds, from: "pending" | "published", reason: z.enum(reviewRejectReasons) }`, returning `WriteResult<{ reviewId: string; status: "rejected" }>`.
  - `REVIEW_CHANGED` (exported string).

- [ ] **Step 1: Write failing integration tests** in `review-moderation.int.test.ts`. Follow `reviews.int.test.ts`'s setup, using `buildWorld()`, `MemoryObjectStore`, and pending reviews inserted by SQL.
  - `approve publishes, sets publishedAt and moderatedAt, clears the reason, and leaves updatedAt unchanged`.
  - `approve writes one review.published audit row with {from: "pending", to: "published", reason: null} and one "Your review is live" notification linking to the policy`.
  - `approve works on a never-edited review with the updatedAt the list returned`: take `updatedAt` from `staffListReviews`, then `JSON.parse(JSON.stringify(...))`.
  - `approve from rejected publishes again`.
  - `reject sets rejected, the reason and moderatedAt, and notifies "Your review wasn’t published" with "Reason: Contains personal details. You can edit it and send it again."`.
  - `take down (from published) clears publishedAt and notifies "We’ve taken your review down"`, with audit `from: "published"`.
  - `REVIEW_CHANGED when the customer edited after the admin read it`, via `updateMyReview` (Turnstile verifier stubbed to pass). Assert no audit row and no notification.
  - `REVIEW_CHANGED when another admin decided first`.
  - `REVIEW_CHANGED for a no-op`: approving a published review, and rejecting with `from: "pending"` a published one.
  - `the same key twice gives the same answer, with one audit row and one notification`.
  - `an admin can't moderate their own review`: CONFLICT_OF_INTEREST, from both writes and the photo link.
  - `a customer and a claims handler are refused both writes` (FORBIDDEN or NOT_FOUND, whatever `requirePermission` throws).
  - `lists page by keyset without repeats or gaps`: 25 pending rows with one shared `updated_at`, read as 20 + 5 with `next` null at the end.
  - `each tab's order`, `counts leave out the admin's own review`, `the photo link is for review photos only (a claim file is NOT_FOUND)` and `opening a photo writes no audit row`.
  - `getStaffConsole`: admin gives `{displayName, initials "RA"-style, roleLabel "Admin", nav.reviews.pending}`; a claims handler gets `nav.reviews: null` and roleLabel "Claims handler"; a customer gets NOT_FOUND.
  - In `permissions.int.test.ts`, add `staffListReviews`, `staffReviewCounts`, `staffGetReviewPhotoUrl` (owner "A", pointing at a photo on `reviewA`) and `getStaffConsole` (owner null). The suite allows a `signed_in` read to answer `NOT_FOUND`, so a customer's refusal fits its rule. Its own test above asserts the code.
- [ ] **Step 2: Run** `vp test run src/server/data/review-moderation.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `review-moderation.ts`.**
  - Each write starts with `requirePermission(actor, "reviews.moderate")`, then reads the review's `customerId`, policy reference, product and the customer's `userId` (`NOT_FOUND` if missing), then `assertNoConflict`.
  - It runs one update with `updatedAt: sql\`${reviews.updatedAt}\``, `where id = $1 and status in (allowed) and date_trunc('milliseconds', updated_at) = $seen`, and `returning`.
  - No row means `rejected(REVIEW_CHANGED)`. Otherwise it writes the audit row and calls `notify`.
  - The list reads photos for the page's reviews in one query (`inArray(files.reviewId, ids)`, not `deleted`, oldest first) and presigns `ready` thumbs.
  - `initials` takes the first letter of the first and last words of `displayName`, upper-cased.
- [ ] **Step 4: Run** `vp test run src/server/data` and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(reviews): staff approve, reject and take down reviews with a stale check, audit and a bell notification; the review queue reads`.
- [ ] **Step 6: Checkpoint review 1** (Sonnet, one agent): the data layer against spec decisions 7–10 and the Review Focus items 1–4, plus the migration's order. Fix Critical and Important findings, and list the minors for the PR.

### Task 3: Server functions, StaffConsole and the /admin routes

**Files:**
- Create:
  - `src/features/staff/server.ts`
  - `src/features/staff/StaffConsole.tsx`, `src/features/staff/staff-console.css`, `src/features/staff/staff-console.browser.test.tsx`, `src/features/staff/console.fixtures.ts`
  - `src/routes/_staff/admin.tsx` (the layout and its loader), `src/routes/_staff/admin/index.tsx` (redirects to `/admin/reviews`), `src/routes/_staff/admin/reviews.tsx`
- Modify: `src/routeTree.gen.ts` (generated, plus `Register`)

**Interfaces:**
- Consumes: Task 2's reads and writes; `logOutHome` (`#/features/auth/log-out`); `Wordmark`, `Icon`, `Badge`, `Dialog` and `useToast`.
- Produces:
  - Server functions:
    - `getStaffConsoleFn()` (GET);
    - `staffListReviewsFn({ data: { status, after? } })` (GET);
    - `staffReviewCountsFn()` (GET);
    - `staffGetReviewPhotoUrlFn({ data: { fileId } })` (GET);
    - `staffApproveReviewFn` and `staffRejectReviewFn` (POST, `{ input, idempotencyKey }`).
  - Each one imports the data layer inside its handler and maps `AuthzError` `FORBIDDEN`/`NOT_FOUND` to `notFound()` for the reads. All responses are `private, no-store`.
  - `<StaffConsole console={StaffConsoleData} current="reviews" | null onLogOut={() => Promise<string | null>}>{children}</StaffConsole>`, where `StaffConsoleData` is `getStaffConsole`'s return type. It's exported from `#/features/staff/types` (a types-only file), so the component doesn't import the server module.
  - The `/admin/reviews` route:
    - `validateSearch` gives `{ status: "pending" | "published" | "rejected" }` (default `pending`; an unknown value becomes `pending`).
    - The loader is `{ first: staffListReviewsFn page, counts }`, or `{ noAccess: true }` when `console.nav.reviews` is null.
    - The title is `Reviews · Kerb ops`.

- [ ] **Step 1: Write failing browser tests** (`staff-console.browser.test.tsx`, with fixtures and no server):
  - `shows "kerb ops", one nav link "Reviews" with badge 12, marked aria-current`.
  - `shows "Rosa Alvarez", "Admin", the initials and Log out`; Log out calls `onLogOut`, and a failure shows a danger toast "Still signed in".
  - `a console with nav.reviews null shows no nav links`.
  - `at 390px the sidebar is a top bar; Menu opens the sheet with focus on Close, Escape closes it and returns focus to Menu`.
  - `the date line reads "Wednesday 2 December 2026"` with the clock fixed (London).
- [ ] **Step 2: Run** `vp test run src/features/staff/staff-console.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Build `StaffConsole` to the frames.** The sidebar is from `Ops · Admin` (`184:3886`). Below 1024px it becomes the top bar and sheet from frame `338:14345`, and the sheet reuses `Dialog`. `<main id="main">` holds the date line, the title and the children. Add a skip link.
- [ ] **Step 4: Add the server functions and routes.**
  - `admin.tsx`'s loader calls `getStaffConsoleFn()` and renders `StaffConsole` around `<Outlet />`.
  - `reviews.tsx` uses `loaderDeps` on `status`. It renders a placeholder until Task 4.
  - Run `tsr generate`, then re-append `Register`.
- [ ] **Step 5: Run** the tests and `vp check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(staff): the staff console with its sidebar, phone menu and the person, and the /admin routes`.

### Task 4: The review queue

**Files:**
- Create:
  - `src/features/staff/reviews/ReviewQueue.tsx`, `ModerationCard.tsx`, `ReasonDialog.tsx`, `PhotoDialog.tsx`, `review-queue.css`
  - `src/features/staff/reviews/review-queue.browser.test.tsx`, `review-queue.fixtures.ts`
- Modify: `src/routes/_staff/admin/reviews.tsx` (render the queue, pass in the server functions as props)

**Interfaces:**
- Consumes:
  - `ModerationReview`, `ReviewCursor`, `REVIEW_CHANGED` (types and the string, through `#/features/staff/types`);
  - `StarsShown`, `REVIEW_TAG_LABELS`, `RATING_WORDS`, `REVIEW_REJECT_REASON_LABELS`, `reasonLabel`;
  - `useIdempotencyKey`, `writeOutcome` (`#/lib/writes`); `RadioGroup`; `Dialog`; `useToast`.
- Produces: `<ReviewQueue status counts first={{ reviews, next }} actions={{ approve, reject, loadMore, photoUrl }} onChanged={() => void} />`.
  - `actions.*` are the Task 3 server functions, passed in by the route.
  - `onChanged` is `router.invalidate()`, which refreshes the counts and the nav badge.
  - No access is a separate `<NoReviewAccess />`, which the route renders when the loader says so.

- [ ] **Step 1: Write failing browser tests** with the actions mocked:
  - `tabs are links with counts; the current one is aria-current`.
  - `a card shows stars and "Very good", tags, title, text, the policy line and "Sent 2 Dec 2026, 14:05"`. Add " · Edited …" only when `updatedAt > createdAt`, and no "Edited" when they're equal.
  - `a <script> title renders as text`.
  - `Waiting cards have Approve and Reject; Published has Take down and "Published 2 Dec 2026"; Rejected has the reason label, "Rejected 2 Dec 2026" and Approve`.
  - `Approve calls approve once with the review's updatedAt, removes the card, shows the toast "Review published" and calls onChanged`.
  - `Reject opens "Reject this review?" with five radios; pressing Reject review with none chosen shows "Choose a reason."; choosing one sends reject with from "pending" and that code`. Focus moves into the dialog, and Escape closes it and returns focus to Reject.
  - `Take down opens "Take down this review?" and sends from "published"`.
  - `a REVIEW_CHANGED answer shows the inline alert with Reload on that card, which calls onChanged`.
  - `a failed write keeps the key, and a retry sends the same key`.
  - `Show more appends the next page and hides when next is null`.
  - `a thumbnail opens the photo dialog "Photo 1 of 2", with Next and Previous loading each photo through photoUrl, and Close`.
  - `each tab's empty sentence` and `NoReviewAccess shows "You don’t have access to reviews."`.
- [ ] **Step 2: Run** `vp test run src/features/staff/reviews`. Expected: FAIL.
- [ ] **Step 3: Build the components to the frames.** Times are London, through the existing date helpers. The card's actions disable while a write is in flight. A card's key rotates after a definite answer, success or `REVIEW_CHANGED`.
- [ ] **Step 4: Run** `vp test --project "component (chromium)"` and `vp check`. Expected: PASS, all files together.
- [ ] **Step 5: Commit** `feat(staff): the review queue with Waiting, Published and Rejected tabs, approve, reject and take down with a reason, photos, and a changed-review alert`.
- [ ] **Step 6: Checkpoint review 2** (Sonnet, one agent) on Tasks 3–4: copy against the frames, keyboard and focus in the dialogs and the sheet, the shared-component rule (no server imports in `StaffConsole` or `ReviewQueue`), and key rotation. Fix Critical and Important findings.

### Task 5: E2E, axe, docs and the PR

**Files:**
- Create: `e2e/review-moderation.spec.ts`
- Modify:
  - `e2e/db.ts` (`makeStaffAdmin(email, displayName)`)
  - `e2e/a11y.spec.ts` (if the queue isn't covered in the new spec)
  - the spec (Status, Notes from the build)
  - the `phase.md` 6.8 row and the `build-plan.md` 6.8 box
  - `e2e/db.ts`'s `publishReview` comment (6.8 now publishes)

- [ ] **Step 1: Add `makeStaffAdmin`.** It's guarded by `OWN_EMAIL` like the other helpers. It inserts `staff_members` (the next free `H-###` code, with `display_name`) and `staff_roles` (`admin`) for the user, in one transaction. No audit row: this is test set-up.
- [ ] **Step 2: Write `review-moderation.spec.ts`:**
  - Customer context: buy a car policy (`buy-policy.ts`) and send a review, reusing the `reviews.spec.ts` steps. Move them to a helper if both specs need them.
  - Admin context:
    - register a second account and turn on 2FA through settings (the `settings.spec.ts` steps; keep the key);
    - call `makeStaffAdmin`;
    - open `/admin/reviews`, which goes to the code challenge; enter `totpNow(key)`;
    - you land on the queue with the review in Waiting. Run axe at 390, 768 and 1440 on the queue, and on the open phone menu at 390;
    - press Approve and see "Review published".
  - Customer: the policy page shows "Published", and the bell has "Your review is live".
  - Admin: open the Published tab, press Take down, and run axe on the dialog. Choose "Contains personal details" and press Take down review.
  - Customer: the policy page shows "Not published" with "Contains personal details", and the bell has "We’ve taken your review down".
- [ ] **Step 3: Ask Damion to apply `0034` to `dev`**, then run the spec locally against your own `vp dev` on port 3000 (ask him to free it if busy) with `stripe listen` if the purchase needs it. Expected: PASS, with axe clean.
- [ ] **Step 4: Run the whole suite in the background** (`vp test`), then `vp check` and `vp build` (with `vp dev` stopped). Expected: PASS.
- [ ] **Step 5: Write the done-markers and notes:**
  - spec Status: done, with the "E2E passed locally" date;
  - Notes from the build: the `moderated_at` backfill, the checkpoint findings and the deferred minors;
  - the `phase.md` row and the `build-plan.md` box.
- [ ] **Step 6: Commit** `test(staff): review moderation E2E with an admin on two-factor, and axe; 6.8 marked done`.
- [ ] **Step 7: Final whole-branch review** (Sonnet, one agent), then fix what it finds.
- [ ] **Step 8: Push and open the PR** into `staging`, following `plan/git-workflow.md` and `.github/pull_request_template.md` exactly (Slice, Done when, Preview, Checks).
  - Title: "feat: approve, reject and take down customer reviews from a new staff console, with a reason the customer sees and a bell notification".
  - The body says migration `0034` must reach `dev` before the preview check, and that the preview needs an admin (`auth:make-admin`) with 2FA.
  - It ends with the Opsed trailer and the Claude Code line.
