# 6.8 Admin console and review moderation

**Status:** done (E2E passed locally on `dev`, 2 Dec 2026; Damion's preview check pending). Spec approved by Damion, 2 Dec 2026, with three changes: the stale check compares at millisecond precision and with the status (moderation was to leave `updated_at` alone, changed during the build because 0002's trigger moves it as the data watermark; see decision 8); a customer's edit clears `moderated_at`; a take-down has its own notification. (Split from the admin area into 6.8, 6.8b and 6.8c, Damion, 2 Dec 2026; fixed reasons over free text, Damion, 2 Dec 2026.)
**Phase:** 06-account-claims

## Goal

An admin signs in and opens the staff console at `/admin`. They work through the reviews customers have sent (6.7):
- **Approve** publishes a review.
- **Reject** needs one reason from a fixed list.
- **Take down** moves a published review to rejected, also with a reason.

The customer gets a bell notification either way. Their policy page already shows where the review stands.

6.8 also builds the **console layout**: the dark sidebar from Figma's "Ops · Admin" page. It's built once here, and 6.8b (users), 6.8c (audit), 6.10 (claims), 6.11 (referrals) and 6.12 (imports) add their pages to it.

**Why:** since 6.7, every review waits as `pending`, with nobody able to approve it. 6.9's public `/reviews` page shows only published ones. Until 7.7's AI check, a person decides every review.

## Approaches

- **Split the admin area** (chosen, Damion, 2 Dec 2026). 6.8 is the console and moderation, 6.8b is staff users, and 6.8c is the audit viewer. Moderation goes first, because reviews are piling up and 6.9 needs published ones. Building all three as one slice was about three times 6.7's size.
- **Rejection reasons: a fixed list** (chosen, Damion, 2 Dec 2026, "in future it can be amended"). Free text would be more flexible, but it can't be counted in Phase 9, and an admin could send a customer something unprofessional. The list can grow later through a migration.

## What exists already

- **The table** `reviews` (4.2, 6.7) has:
  - `status` (`pending | published | rejected`);
  - `moderation_reason` (free text, never set by the app yet; the seed writes "Contains personal details" on rejected rows);
  - `published_at`, with a check that it's set exactly when the status is `published`;
  - `updated_at`, which `$onUpdate` moves forward on every Drizzle write ([columns.ts](../../../src/server/db/schema/columns.ts)). Postgres stores it to the microsecond, and a JS `Date` holds only milliseconds.

  The data contract drops `moderation_reason`.
- **The customer's side** (6.7): `reviewStatusLine()` shows "Not published" with `moderationReason` as its detail, or the guidelines line when there's no reason. Editing a review sets it back to `pending` and clears the reason and the published date.
- **Permissions** ([permissions.ts](../../../src/server/auth/permissions.ts)): `reviews.moderate` is admin only. `defineRead` and `defineWrite` check it, and `assertNoConflict` refuses staff acting on their own customer record.
- **The staff guard** ([_staff.tsx](../../../src/routes/_staff.tsx)): a pathless layout. Guests go to log in, customers go to `/account`, and staff without 2FA, or whose session hasn't given its code, go to the 2FA pages. `/staff` is a placeholder page ("The staff area opens in 6.10").
- **Staff file links:** `staffGetFileUrl` only covers claim files, and writes `file.viewed`. Review photos (`review_photo`, up to 3, 4.10) have no staff link yet.
- **The bell** (6.6): `notify(tx, {userId, type, title, body, linkPath})` in [notification-rows.ts](../../../src/server/data/notification-rows.ts) inserts in the caller's transaction. Any `area.verb` type works, with no migration.
- **Audit:** `audit(tx, {actor, action, entityId, changes})`, with actions registered in [actions.ts](../../../src/server/audit/actions.ts). There are no review actions yet.
- **Figma:** "Ops · Admin" (`184:3886`, Account · Web) draws the console:
  - a dark green sidebar with the "kerb ops" wordmark, nav items with icons and an optional count badge, and the signed-in person at the bottom (initials, name and role);
  - a date line and a page title;
  - cards on a sunken background.

  It's drawn at 1280 for customers, policies and payments, which aren't in any slice. **There's no review frame.**

## Decisions

1. **Routes** live under the `_staff` guard:
   - `/admin` redirects to `/admin/reviews`.
   - `/admin/reviews?status=pending|published|rejected` defaults to `pending`.

   The `/staff` placeholder stays until 6.10. **A claims handler** who opens `/admin/reviews` sees the console with an empty nav and "You don't have access to reviews.", rather than a crash. The data layer refuses them anyway.
2. **The console layout** is `StaffConsole`, built from the Figma page:
   - **Sidebar:** the "kerb ops" wordmark, then the nav. **Nav lists only built tools the person has permission for**: in 6.8 that's just "Reviews", with the pending count as its badge. At the bottom are the person's initials, display name and role ("Admin"), and "Log out".
   - **Main:** the page title, a sunken background and cards.
   - **Under 1024px** the sidebar becomes a top bar with the wordmark and a "Menu" button that opens the nav as a sheet. It's built for desktop first, but staff can work from a phone.

   The layout imports no server functions. The route's loader passes the person and the counts (the shared-component rule from 6.6).
3. **The queue** has three tabs: **Waiting** (pending, oldest first), **Published** (newest published first) and **Rejected** (newest first). Each tab shows its count, and lists load 20 at a time with "Show more", using keyset paging on (date, id).
4. **A review card** shows:
   - the stars and rating word, the tags, the title and the full text (plain text, as everywhere), and photo thumbnails;
   - "Jane C. · Car insurance · KRB-482913", and sent or edited times ("Sent 2 Dec 2026, 14:05"; on Waiting cards only, "Edited …" when `updated_at` is after `created_at`);
   - on Rejected, the reason, and on Published, the published date.

   A thumbnail opens the full photo in a dialog. **No free customer details** beyond that line: no email, address or phone.
5. **Actions:**
   - **Waiting:** "Approve" and "Reject".
   - **Published:** "Take down".
   - **Rejected:** "Approve", to correct a mistake.

   Reject and Take down open a dialog to choose one reason (radio buttons) with "Reject review" or "Take down review". Approve has no dialog: it acts at once, and the card leaves the list with a toast ("Review published").
6. **The reasons** are codes stored in `moderation_reason`:

   | Code | Shown to staff and customer |
   |---|---|
   | `personal_details` | Contains personal details |
   | `offensive` | Offensive language |
   | `not_about_kerb` | Not about Kerb insurance |
   | `advertising` | Advertising or spam |
   | `unsuitable_photo` | A photo isn't suitable |

   They live in `reviewRejectReasons` in `values.ts`, with labels in `src/features/reviews/schema.ts`. The customer's status line maps the code to its label. An unknown code falls back to the guidelines line.
7. **Migration `0034`:**
   - It first converts existing rows: "Contains personal details" becomes `personal_details`, and any other value becomes `null`. This follows the data-first rule from 0018.
   - Then it adds `reviews_moderation_reason_check` (null, or one of the codes) and `moderated_at timestamptz`, set on every decision. A customer's edit (6.7's `updateReview`) clears it along with the reason and the published date, so "time to decision" counts from the version that was sent.
   - The data contract **keeps** `moderation_reason` (now codes, no free text) and `moderated_at`, so Phase 9 can count reasons and time to decision.
   - Who decided stays in the audit log only.
8. **Writes:**
   - `staffApproveReview({reviewId, seenUpdatedAt, seenPhotoIds})` sets `published`, `published_at = now()`, `moderation_reason = null` and `moderated_at = now()`.
   - `staffRejectReview({reviewId, reason, seenUpdatedAt, seenPhotoIds, from})` sets `rejected`, the reason, `published_at = null` and `moderated_at`. It serves both Reject (`from: "pending"`) and Take down (`from: "published"`).

   Both:
   - need `reviews.moderate` and `assertNoConflict`;
   - **move `updated_at`, as every change does.** *(Changed during the build, 2 Dec 2026: the approved spec said to leave it alone, but 0002's `reviews_set_updated_at` trigger moves it on every update because it's the data pipeline's watermark. A decision that left it alone would never reach Phase 9.)* So "Edited" shows on **Waiting cards only**. A pending review's `updated_at` moves only when the customer edits it, so `updatedAt > createdAt` is true there;
   - **refuse a stale decision.** The update matches `date_trunc('milliseconds', updated_at) = seenUpdatedAt` (a JS `Date` has no microseconds) **and** the status the action starts from: Approve from `pending` or `rejected`, Reject from `pending`, Take down from `published`. If no row matches, the answer is `REVIEW_CHANGED`, and the page says "This review changed while you were looking. Reload to see it." The time catches a customer's edit, and the status catches a second admin. *(Added during the build: photos live in `files`, so a photo added or removed doesn't move `updated_at`. The decision also sends the photo ids the admin saw, and a different set is `REVIEW_CHANGED` too.)*;
   - so a no-op, such as approving an already published review, is refused the same way;
   - write the audit row, `review.published` or `review.rejected`, with `{from, to, reason}`, plus a bell notification, in one transaction;
   - are idempotent with keys `review.approve` and `review.reject`. There's no rate limit for staff.
9. **The customer's notification** links to `/account/policies/{reference}`:
   - Approved: "Your review is live", with body "Thanks for reviewing your car insurance. It’s now on our site."
   - Rejected: "Your review wasn’t published", with body "Reason: {label}. You can edit it and send it again."
   - Taken down: "We’ve taken your review down", with the same body. The audit action stays `review.rejected`, with `from: published`.

   Car or home follows the policy. There's no email.
10. **Reads:**
    - `staffListReviews({status, after?})` returns up to 20 review rows, each with the policy reference and product, "shown as", and photo thumbnail links.
    - `staffReviewCounts()` returns `{pending, published, rejected}`.
    - `staffGetReviewPhotoUrl({fileId})` returns a full-size link.

    All of them need `reviews.moderate`. **Opening review photos isn't audited:** the customer sent them to be published, unlike claim files. The decisions are audited. *(my call)* The permission suite gets a row for each.
11. **Not in 6.8:**
    - users and deactivation (6.8b) and the audit viewer (6.8c);
    - editing a customer's words, a staff-only note, free-text reasons, removing a single photo, and email to the customer;
    - bulk actions;
    - the public pages (6.9);
    - the AI check (7.7).

## Figma

Drawn 2 Dec 2026 from [08-figma-brief.md](08-figma-brief.md), on High Fidelity Wireframes `32:15957`. A first drawing with a review table and a detail page was redrawn to the brief (Damion's choice). The frames are `6.8 / <screen> / <state> / <width>`:

| Screen | Web 1440 | Mobile 390 |
|---|---|---|
| Reviews · Waiting (two cards, "Show more") | `338:11040` | `338:11278` |
| Reviews · Published ("Take down") | `338:11504` | |
| Reviews · Rejected (reason, "Approve") | `338:11662` | |
| Reviews · Review changed (inline alert, "Reload") | `338:11807` | `338:12048` |
| Reject dialog · Reason selected | `338:12246` | `338:12942` |
| Reject dialog · "Choose a reason." error | `338:12491` | `338:13169` |
| Take down dialog · Reason selected | `338:12717` | |
| Photo dialog · Photo 1 of 2 | `338:13377` | `338:13597` |
| Reviews · "Review published" toast | `338:13817` | |
| Empty · Waiting, Published, Rejected | `338:13943`, `338:14054`, `338:14150` | |
| No access (claims handler) | `338:14243` | |
| Console menu · Open (sheet) | | `338:14345` |

The layout follows "Ops · Admin" (`184:3886`): the sidebar with "Reviews" and its count badge, and "Rosa Alvarez · Admin" with "Log out" at the bottom; the date line ("Wednesday 2 December 2026") and the page title; the tabs with counts; cards on the sunken background. The status badges say "Waiting for checks", "Published" and "Not published", as on the customer's policy page. The Rejected card shows the reason and "Rejected {date}" as plain lines.

## In scope

- Migration `0034`, `reviewRejectReasons`, the data-contract change and the seed's codes.
- `src/server/data/review-moderation.ts`: the reads and writes above, with audit actions `review.published` and `review.rejected`, and permission-suite rows.
- `StaffConsole` and the `/admin` routes; the review queue, card and dialogs.
- The customer status line mapping a code to its label.
- `plan/figma.md` rows.

## Tests

| Kind | What |
|---|---|
| Unit | Reason codes ↔ labels, and an unknown code falls back. The status line shows each label |
| Integration | Approve sets published, `published_at` and `moderated_at`, clears the reason, moves `updated_at` (the watermark), and writes one audit row and one notification. Reject and Take down set the reason and clear `published_at`, each with its own notification title. A never-edited review (a microsecond `updated_at` from `defaultNow()`) can be approved with the time the list returned. A stale `seenUpdatedAt` (the customer edited) or a changed status (another admin decided) gives `REVIEW_CHANGED` and writes nothing. A customer's edit clears `moderated_at`. A no-op is refused. An idempotent replay gives the same answer, once. A customer and a claims handler are refused every function. An admin can't moderate their own review. Lists page by keyset without repeats. Counts. The migration's check refuses an unknown code |
| Component | Console nav shows only Reviews, with its count. The phone menu opens and closes, with focus. Tabs and counts. A card shows plain text (a `<script>` title as text). Approve gives a toast and removes the card. The reject dialog needs a reason, with focus and Escape. `REVIEW_CHANGED` gives the reload message. A handler sees "You don't have access to reviews." Empty states |
| E2E | An admin made in the test, with no seeded secret: register a fresh user, turn on 2FA on the settings page with `totpNow` (as `settings.spec.ts` does), promote them to admin in the test database as `auth:make-admin` does, and sign in again with a code. A customer who sent a review (6.7's journey): the admin approves it → the customer's policy page shows "Published" and the bell has "Your review is live". Then the admin takes it down with "Contains personal details" → the customer sees "Not published · Contains personal details". axe on the queue, the dialog and the phone menu at 390, 768 and 1440px |

## Done when

- An admin can approve, reject and take down reviews from `/admin/reviews`, each with an audit row and a bell notification for the customer.
- The console layout is in place for 6.8b and 6.8c.
- Preview checked by Damion, including a phone.

## Notes from the build

- **Where the code is:**
  - Data: `src/server/data/review-moderation.ts` (`staffListReviews`, `staffReviewCounts`, `staffGetReviewPhotoUrl`, `getStaffConsole`, `staffApproveReview`, `staffRejectReview`). `linkFor` moved to `file-rows.ts` so both photo links share it.
  - UI: `src/features/staff/` (`StaffConsole`, `types.ts`, `server.ts`) and `src/features/staff/reviews/` (`ReviewQueue`, `ModerationCard`, `ReasonDialog`, `PhotoDialog`, `NoReviewAccess`). Routes: `src/routes/_staff/admin.tsx`, `admin/index.tsx`, `admin/reviews.tsx`.
  - E2E: `e2e/review-moderation.spec.ts`, with `makeStaffAdmin`, `deactivateStaff` and `backdateReview` in `e2e/db.ts`.
- **Changed from the approved spec:**
  - **Decisions move `updated_at`** (decision 8). Migration 0002's `reviews_set_updated_at` trigger forces it, because it's the data pipeline's watermark. So "Edited" shows on Waiting cards only.
  - **Photo changes count as "changed"** (decision 8). Decisions send `seenPhotoIds`, from the checkpoint 1 review.
  - **`0034` backfills `moderated_at`**: from `published_at` for published reviews and `updated_at` for rejected ones. It does this **before** converting the reasons, because the conversion `UPDATE` fires the trigger and would stamp the migration time.
- **Calls made in the build:**
  - Badge tones follow the redrawn frames: Waiting is amber, Published green, Not published red.
  - Only Approve has a toast. A rejected or taken-down card just leaves the list.
  - Tabs and nav are plain links.
  - Pages loaded with "Show more" survive a decision's refresh.
  - Focus moves to the next card's heading when a card leaves.
- **E2E on `dev`:**
  - The spec makes a fresh account an admin, turns on 2FA through the staff set-up page, and deactivates the admin at the end.
  - It backdates its own review to 2020, so it's first in Waiting whatever else `dev` holds.
  - On `dev`, the 6.7 review page never goes network-idle on a direct load, so the spec waits for the Turnstile token instead.
- **Deferred minors** (from the two checkpoint reviews):
  - No database check that a rejected review has `moderated_at`.
  - No test that a replay after `REVIEW_CHANGED` runs again.
  - No test of a photo without a thumbnail.
  - The reject key is per card, so a network failure followed by a different reason costs one conflict.
  - `ReasonDialog` keeps the last reason after a "changed" close, and Escape while busy closes it.
  - A log-out failure from inside the phone menu toasts behind the sheet.
  - `PhotoDialog` briefly shows the previous link on reopen, and focus drops when Next or Previous becomes disabled.
  - The Log out link is 32px tall.
  - The dialog title flips while a take-down dialog closes.
- **Final review fixes:**
  - A review photo confirmed after a decision is refused (`confirmUpload` checks the review is pending, under a row lock that waits for a decision in flight). The queue shows, and decisions compare, ready photos only.
  - Reload on a card from "Show more" re-reads those pages too.
  - Deferred: expression indexes for the queue's `date_trunc` sort if volume grows; a staff-code race between two E2E runs at once; an edited review moving to the end of Waiting on Reload.
- **Preview check fixes (Damion, 3 Dec 2026):**
  - Stars showed black with no empty outlines. 6.7's star colours were scoped to its own wrappers, and now include `.review-mod`.
  - A business policy's card showed "Jack T. ·· KRB-…" with no product. The card now labels all three products.
