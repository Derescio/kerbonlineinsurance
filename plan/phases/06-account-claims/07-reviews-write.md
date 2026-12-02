# 6.7 Reviews, write: the review page, tags, photos and the "Leave a review" card

**Status:** done (spec approved by Damion, 2 Dec 2026, approach A: a page of its own per policy; Figma frames first, then build; E2E passed locally on `dev`, 2 Dec 2026; Damion's manual check pending)
**Phase:** 06-account-claims

## Goal

A policyholder writes a review of one of their policies at `/account/policies/$reference/review`. A review has:
- a star rating from 1 to 5;
- optional tags for the parts of Kerb it's about;
- a title and the review text;
- up to 3 photos.

They can come back to the same page to edit it. The Overview shows a "Leave a review" card while they have an active policy with no review, and the policy page shows a "Your review" card with its status.

Every review is saved as `pending`. Nothing is published in 6.7: the admin queue (6.8) approves or rejects, and the public pages come in 6.9. Approved reviews start publishing automatically with the AI check in 7.7.

**Why:** real reviews replace the landing page's "Reviews coming soon" (3.x took the invented "4.8 / 5" off). They feed Kerbie's `getReviewSummary` (7.4) and the "review ratings" gold model in Phase 9. Tags say which part of Kerb a review is about, which the stars alone can't say. Phase 9 can then report rating by part of the journey ("Claims 3.1, Price 4.6") (Damion, 2 Dec 2026: the tags are there to enrich the data).

## Approaches

Damion chose **A** (2 Dec 2026).

- **A. A page of its own per policy (chosen).** `/account/policies/$reference/review` handles writing and editing. The Overview card and the policy page both link to it. It has room on a phone for the stars, tags, two text fields, 3 photos and the Turnstile check. The back button works, and a deep link can be sent later (for example a "how was it?" email).
- **B. A dialog over the Overview or the policy page.** Quicker to reach, but cramped at 390px with uploads and Turnstile in it, and closing it loses what was typed.
- **C. A Reviews tab in the account** listing every policy with its review. It's easy to find a review to edit, but it adds a tab for something most people do once. A's policy-page card covers editing.

## What exists already

- **The table** (4.2) is `reviews` in `src/server/db/schema/reviews.ts`. It has `policy_id` (unique: one review per policy), `customer_id`, `rating` (`smallint`, check 1–5), `title`, `body`, `status` (`pending | published | rejected`, default `pending`), `moderation_reason`, `published_at` (set exactly when published) and `created_at`/`updated_at`. A composite foreign key to `policies (id, customer_id)` means only the policy's holder can own its review. It had no `tags` column until this slice's migration `0033`.
- **Photos** (4.10):
  - `review_photo` in `src/server/uploads/limits.ts` takes up to 3 images per review (JPEG, PNG, HEIC, WebP, re-encoded to WebP).
  - `createUpload` in `src/server/data/files.ts` accepts them only while the review is `pending` and the customer's own. Otherwise it refuses with "This review can't take new photos."
  - `deleteMyFile` removes a photo only from a pending review.
  - 6.5's `UploadZone`, `PhotoGrid` and `use-claim-uploads` do the claim side.
- **Closing an account** already deletes the customer's reviews and marks their photos `deleted` (`file-rows.ts`, 4.10 call 10).
- **Writes** go through `defineWrite` (`src/server/data/define.ts`):
  - access first, then validation, then a replay check against the idempotency key, then the rate limit;
  - a `before` hook runs after the limit, so a failed check still counts;
  - the browser's key comes from `useIdempotencyKey` (`src/lib/writes.ts`). `engineering.md` §8 already lists "post a review" as an idempotent write.
- **Turnstile** has a widget (`src/features/auth/Turnstile.tsx`), but the only server check is Better Auth's captcha plugin on sign-up and reset. There's no general server-side `siteverify` call.
- **The seed** writes reviews with `REVIEW_TEXTS` (`scripts/seed/names.ts`): customer A has a published one, and about a quarter of the crowd have one (pending, published or rejected with "Contains personal details").
- **Pages:**
  - `Overview.tsx` has stats, "Add a product" cards and "Your policies".
  - `PolicyDetailPage.tsx` has cards for drivers, home, documents and changes.
  - The route `account_.policies_.$reference.tsx` is a leaf today.
- **Figma:** the review screens aren't drawn yet (`plan/figma.md`, "Not in Figma yet"). The Stars component is `104:2502`. A brief comes with this spec: [07-figma-brief.md](07-figma-brief.md).

## Decisions

1. **Who can review what.**
   - The holder of a policy can review it, whatever its status: active, cancelled or lapsed. Someone who left still had the experience.
   - Car and home in a bundle are two policies, so two reviews.
   - Anyone else's policy, or an unknown reference, gives the account 404.
   - A customer with a closure pending can still write one. It goes with the account. *(my call: no special case)*

2. **The route** is `/account/policies/$reference/review`, file `account_.policies_.$reference_.review.tsx`. The trailing `_` keeps it from nesting under the policy page, which is a leaf.
   - One page for writing and editing. With a review it opens filled in.
   - `private, no-store`, like the other account pages.

3. **The form** follows the frames. Its fields, in order:

   | Field | Rule | Message when wrong |
   |---|---|---|
   | Rating | required, 1–5. A radio group drawn as stars, keyboard operable, labelled "1 star" … "5 stars" | "Choose a star rating." |
   | Tags | optional, any number of the six in decision 4 | — |
   | Title | required, trimmed, 3–80 characters | "Add a title of at least 3 characters." / "Keep the title to 80 characters." |
   | Your review | required, trimmed, 20–2,000 characters. Line breaks are kept, and there's a live counter | "Write at least 20 characters." / "Keep your review to 2,000 characters." |
   | Photos | optional, up to 3 | as 4.10's upload messages |
   | Turnstile | required to send | "Please complete the check and try again." |

   *(my call on the lengths: 2,000 matches claim messages; 20 keeps out "good")*

   - **Above the button:** "Shown as Jane C. · Verified Kerb demo customer". This is 6.9's display name, worked out on the server from the customer's name.
   - **Under it:** "We check every review before it appears on our site. Please don't include your policy number, registration, address or contact details." This anticipates 7.7's checks.
   - **The button** is "Send review", or "Save changes" when editing.
   - **The text is plain** everywhere: stored as typed (trimmed) and rendered as text, never HTML. A `<script>` title shows as those characters.

4. **Tags** are a fixed list, and the customer ticks any number of them, or none. Each is stored as a key and shown as a label:

   | Key | Label |
   |---|---|
   | `price` | Price |
   | `buying_online` | Buying online |
   | `customer_service` | Customer service |
   | `making_changes` | Making changes |
   | `claims` | Claims |
   | `renewal` | Renewal |

   - They live in `values.ts` as `reviewTags`, with labels next to the form.
   - **The new column** is `reviews.tags text[] not null default '{}'`. A check (`tags <@ array[...]::text[]`) stops Postgres taking anything not on the list. Zod refuses duplicates and unknown keys, and stores them in the list's order.
   - **Migration `0033`** adds the column and the check. Existing rows get `{}`. It's safe for staging's current code, which never reads `tags`.
   - **The seed:** each `REVIEW_TEXTS` entry gains the tags its text is about ("Claim sorted fast" → `claims`), so the seeded data has tags for Phase 9.
   - Every tag is offered on every policy, even Renewal on a first-year policy. *(my call: the list is short, and a tag the customer picks wrongly costs nothing)*

5. **Two writes**, in a new `src/server/data/reviews.ts`. Both are `defineWrite`, signed in, idempotent and rate-limited:
   - **`submitMyReview({ reference, rating, tags, title, body, turnstileToken })`** inserts a `pending` review for the customer's own policy and returns `{ reviewId }`.
     - A second review for the same policy, from another tab, is refused with "You've already reviewed this policy." and a link to edit it. Both the unique violation and a pre-check map to this.
     - The idempotency action is `review.submit`.
   - **`updateMyReview({ reference, … })`** changes the customer's own review. It sets the status back to `pending` and clears `moderation_reason` and `published_at`, whatever the review's status was. It returns `{ reviewId }`. The idempotency action is `review.update`.
     - **Why back to pending:** otherwise an approved review could be changed to text nobody checked. The policy page and the edit page both say so before saving (decision 8).
   - **The rate limit** is `REVIEW_WRITE_RULE`, 10 an hour per user, in `rate-limit-rules.ts`.
   - **Turnstile:** both writes check the token in `before`, so a failed check counts toward the limit, and a replay never needs a new token.
     - The check is a new `verifyTurnstile(token, ip)` in `src/server/security/turnstile.ts`. It posts to Cloudflare's `siteverify` with `TURNSTILE_SECRET_KEY` and has a 5-second timeout.
     - A failure, a timeout or Cloudflare being down refuses the write with the Turnstile message. *(my call: fail closed, as Better Auth does)*
     - Tests stub `fetch`.
   - **Hashing:** the idempotency hash covers the parsed input without the Turnstile token, because the token changes on every widget refresh.
   - **No audit row.** Customer content writes aren't audited (engineering §8). The moderation decision in 6.8 is.

6. **Photos go up after the review row exists**, because a `review_photo` needs a pending review as its parent.
   - **Photo changes are staged** in the page until the button is pressed: photos picked and photos marked for removal. Then the page:
     1. sends the review (submit or update), which makes it `pending`;
     2. uploads each new photo through 4.10's `createUpload` → R2 → `confirmUpload` with the returned `reviewId`;
     3. removes each marked photo with `deleteMyFile`.
   - **A photo that fails** leaves the review saved. The page stays on the form with "Your review is saved. 1 photo didn't upload." and a retry, and the button changes to "Save changes".
   - **The upload hook:** 6.5's `use-claim-uploads` is generalised to take the parent kind and id, or wrapped by a `use-review-photos` that reuses its upload steps. That's for the plan to choose.
   - Photos stay private until 6.9's `/media/r/:fileId`, which serves only published reviews' photos. On this page they show through `getMyFileUrl`, as claim thumbnails do.

7. **After sending**, the page swaps the form for a thank-you panel:
   - the heading "Thanks for your review";
   - "We check every review before it appears on our site. You can edit it from your policy page.";
   - buttons "Back to your policy" and "Back to overview";
   - focus moves to the heading.

   A refresh after sending shows the filled-in edit form with its status line (decision 8). *(my call: no separate route for "thanks")*

8. **The review's status, on the review page and the policy page:**

   | Status | Line | Card actions |
   |---|---|---|
   | none | "How's your cover going? Tell other customers." | Leave a review |
   | pending | "Waiting for checks" (info badge) | Edit review |
   | published | "Published 6 Oct 2026" (success badge) | Edit review. "Editing sends it for checks again." |
   | rejected | "Not published" (warning badge), with the moderation reason as plain text, or "It didn't meet our review guidelines." when the reason is empty | Edit and resend |

   - **The policy page card** shows the stars, tags, title and the first two lines of the text.
   - **On the review page,** the edit form shows the same status line above the form.

9. **The Overview card "Leave a review"** shows only while the customer has at least one **active** policy with no review.
   - It names one policy, the longest-held, so the review is about the most experience: the policy line, for example "Volkswagen Golf · KR24 BXL".
   - The copy is "How are we doing?" and "Tell other customers what it's like to be insured with Kerb.", with the button "Leave a review".
   - There's no dismiss, since it disappears once they write one. *(my call: a dismiss needs stored state, and Damion's row says the card is "for any policyholder who hasn't reviewed")*
   - **Where it goes** follows the frame. My suggestion to Figma is under the stats, above "Your policies".

10. **Reads:**
    - **`getMyReviewPage({ reference })`** returns:
      - the policy's line, product and status;
      - the display name for "Shown as";
      - the review, if there is one: rating, tags, title, body, status, moderation reason, published date and photos with thumbnail links.
    - **The policy detail read** gains the same review summary, without the photos.
    - **The Overview's read** gains `reviewPrompt`: `{ reference, policyLine } | null`. It's one query: the oldest active policy with no review, using a `left join` on `reviews`.
    - Shared components such as headers and shells don't import these server functions. The Overview and policy pages are routes, so their loaders call them as usual.

11. **Not in 6.7:**
    - moderation, the admin queue and its notifications (6.8);
    - `/reviews`, the landing trust section and `/media/r` (6.9);
    - the AI check and auto-publish (7.7);
    - deleting your own review (an account closure still removes it);
    - asking for reviews by email;
    - replies from Kerb;
    - "helpful" votes.

## In scope

- Migration `0033` (`reviews.tags`) and `reviewTags` in `values.ts`; the seed's tags.
- `verifyTurnstile` and its unit tests.
- `src/server/data/reviews.ts`: `getMyReviewPage`, `submitMyReview`, `updateMyReview`; the policy-detail and Overview read changes; the permission suite entries.
- The review page (form, photos, thank-you, status line), the policy page card and the Overview card.
- The upload hook generalised for review photos.
- `plan/figma.md` rows for the new frames, and "Review UI (6.7)" removed from "Not in Figma yet".

## Out of scope

Everything in decision 11.

## Tests

| Layer | What |
|---|---|
| Unit | Review input schema: rating 0 and 6 refused, 1 and 5 kept; title 2 / 3 / 80 / 81 characters; body 19 / 20 / 2,000 / 2,001, measured after trimming; tags: an unknown key, a duplicate, the list order kept, an empty list allowed (phase test row "Review schema (rating 1–5, title and body lengths, tags)"). Display name "Jane C." from first and last names, including a one-word name. `verifyTurnstile`: success, `success: false`, a non-200 response, a timeout and a network error (fetch stubbed). The status line per status, including a rejected review with no reason |
| Integration | Postgres refuses a tag not on the list, and existing rows read `{}` after `0033`. `submitMyReview`: stores a trimmed pending review with tags; the same key twice makes one row; a second key for the same policy is refused with the "already reviewed" message; another customer's policy is `NOT_FOUND`; a failed Turnstile check is refused and counted; the 11th write in an hour is `RATE_LIMITED`; a replay passes with the limit used up. `updateMyReview`: a published review becomes pending with `published_at` and `moderation_reason` cleared; a rejected one the same; another customer's is `NOT_FOUND`. Photos: a 4th refused; uploading to a published review refused until an update makes it pending, then allowed. `getMyReviewPage` returns only the customer's own review and photo links. The Overview's `reviewPrompt`: the oldest active policy without a review; null when every active policy has one; a cancelled policy without a review doesn't prompt. The permission suite covers every new function |
| Component | Review form: stars by keyboard (arrows, Home and End) with names read out; each error message; the counter and over-limit; tags toggle and are read as pressed; "Shown as"; sending before the Turnstile check finishes shows "Wait for the check above to finish, then try again." (sign-up's pattern, widget mocked); staged photos with removal; a photo failure after save shows the saved message and the retry; the thank-you panel takes focus; a `<script>` title renders as text. Edit form per status, with its status line. Policy page card in each of the four states. Overview card shown with a prompt and absent without one |
| E2E | Seeded customer with an active policy and no review: the Overview shows "Leave a review" → write a 4-star review with two tags and one photo → thanks → the Overview card has gone → the policy page shows "Waiting for checks" → edit the title → saved, still pending. Customer A's published review: the policy page shows "Published", Edit warns it goes back for checks. axe on the review page (empty, filled with errors, thanks) and the Overview at 390, 768 and 1440px. Runs locally against `dev`, as 6.5's and 6.6's did (photos need R2) |

## Done when

- A policyholder can write a review of any of their policies, with stars, tags, title, text and up to 3 photos, and edit it later. Each save is pending.
- The Overview's card and the policy page's card lead to it and show where it stands.
- The tests above pass in `ci`, and the E2E passes locally against `dev`.
- Preview manual check by Damion, including a phone.

## Notes for the plan

- The route file is `account_.policies_.$reference_.review.tsx`. `tsr generate` drops the `Register` block from `routeTree.gen.ts`, so re-append it.
- Don't run `db:migrate`: `dev` is also staging. `0033` reaches `dev` when Damion says, before the preview check. The integration setup migrates the test database.
- The Turnstile widget on the review page needs nothing new in the CSP (4.4 already allows it). Check `security-headers.test.ts` still passes.
- Shared UI loads server functions lazily (`() => import(...)`), and the browser project runs together (`vp test --project "component (chromium)"`, about 30 seconds) before pushing. That's 6.6's lesson.
- Don't run component tests or the build while `vp dev` is up. Before the E2E, check port 3000 for an old `vp dev`.
- Reuse `claimPolicyLine`/`policyTitle` (`summaries.ts`, `policy-labels.ts`) for the policy line, `Card`, the badge tones and 6.5's upload components.

## Notes from the build

- **Where the code is:**
  - Data: `src/server/data/reviews.ts` (`getMyReviewPage`, `getMyReviewPrompt`, `submitMyReview`, `updateMyReview`) and `review-rows.ts` (the policy page's summary, read inside `getMyPolicy`). Turnstile: `src/server/security/turnstile.ts`.
  - Page: `src/features/reviews/` (`ReviewPage`, `StarRating`, `TagPicker`, `ReviewPhotos` with `use-review-photos`, `ReviewThanks`, `YourReviewCard`, `LeaveReviewCard`, `StarsShown`). Route `account_.policies_.$reference_.review.tsx`.
- **The frames added a line** under the policy: "Car insurance · Active since 12 Mar 2026". The page read returns the policy's `startsOn` for it. A cancelled or lapsed policy says "Started {date}". *(my call)*
- **The policy card shows "Jane C. · Verified Kerb demo customer"**, as the frames draw, from the policyholder's name. It sits under Drivers (or the home) in the left column.
- **Photo removals go before uploads** (decision 6 said uploads, then removals). The server counts every photo toward the 3, so swapping one on a review that has 3 would otherwise be refused.
- **A photo that fails** leaves the form open with "Your review is saved. 1 photo didn’t upload." and "Try again" on that tile. When the last failed photo goes up (or is removed), the page shows Thanks. A removal the server refuses counts as a failure too.
- **Stars are native radios:** the arrows move the choice. Home and End aren't added.
- **One server function saves** (`saveMyReviewFn({ kind })`). The page takes `save`, `onStale` and `photoDeps` as props, as 6.6's messages do.
- **The star gold** `#d4af37` comes from Figma's Rating / 5 Stars. It's a local custom property in `reviews.css`, since there's no token for it.
- **The E2E waits for hydration** on each page before typing. Text typed before React hydrates is put back to the stored value when it does.
- **Checkpoint reviews** (Sonnet, after Tasks 4 and 7). Fixed from them:
  - the rating error now moves focus to the stars;
  - Thanks waits for every photo of a save (it could show while one was still uploading).
- **Deferred minors:**
  - Titles accept line breaks.
  - An emoji counts as 2 characters toward the limits.
  - Saving an unchanged published review still sends it for checks again (the page warns).
  - "Try again" and Remove stay enabled during a save.
  - Focus is lost when a tile is removed or the third photo hides "Add photos".
  - After "already reviewed", the form reloads from the stored review and drops what was typed.
  - A server error on an unknown field (such as tags) shows nothing.
  - A send that throws (a 500 or a dropped connection) keeps the spent Turnstile token, so the retry needs one more tick of the check.
  - If a save went through but its answer was lost, and the customer edits the text before sending again, the second send is refused as a conflict and the form reloads the first text. No duplicate is stored.
  - A photo that is neither ready nor deleted shows as a tile with no thumbnail and counts toward the 3 (it can be removed).
- **Final review** (Sonnet, whole branch): no Critical or Important findings. The last three minors above are its.
- **Migration `0033`** adds `reviews.tags` and its check. Applied to `dev` by Damion on 2 Dec 2026.
- **Flaky browser tests:** running the whole browser project, one quote or policy-change test times out per run, a different one each time, and each passes alone. It happens without 6.7's changes too.

## Commit message

`feat: write a review of a policy with stars, tags, a title, your words and up to 3 photos, edit it later, and see it waiting for checks, from the Overview or the policy page`

## Sources

- Phase row 6.7 and test row "Review schema" (`phase.md`); 4.2 decision 9; 4.10 (`engineering.md` §uploads); `engineering.md` §8 (idempotent writes) and §9 (Turnstile, CSP and plain-text public pages).
- Figma (drawn 2 Dec 2026, High Fidelity Wireframes `32:15957`):
  - Review page `319:10662`–`319:10714`: Empty `319:10662`/`10664`/`10666`, Filled `319:10668`/`10670`/`10672`, Errors `319:10674`/`10676`/`10678`, Sending `319:10680`/`10682`/`10684`, Saved · photo failure `319:10686`/`10688`/`10690`, Thanks `319:10692`/`10694`/`10696`, Editing · waiting for checks `319:10698`/`10700`/`10702`, Editing · published `319:10704`/`10706`/`10708`, Editing · not published `319:10710`/`10712`/`10714` (Web / Tablet / Mobile).
  - Overview · Leave a review `323:9628`, `323:9688`, `323:9748`.
  - Policy page · Your review: None `323:9924`/`10060`/`10197`, Pending `323:10341`/`10477`/`10614`, Published `323:10758`/`10894`/`11031`, Rejected `323:11175`/`11311`/`11448`.
  - Brief: [07-figma-brief.md](07-figma-brief.md).
