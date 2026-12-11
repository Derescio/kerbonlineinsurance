# 6.6 The claim page: tracker, settlement, messages, files and the bell

**Status:** done (spec approved by Damion, 1 Dec 2026, approach A: Figma frames first, then build; E2E passed locally on `dev`, 1 Dec 2026; Damion's manual check pending)
**Phase:** 06-account-claims

## Goal

A customer opens a claim they've sent and sees everything about it on one page at `/account/claims/$reference`:
- where it stands, as a four-stage tracker, plus a dated activity list;
- the settlement once it's approved;
- the conversation with their claims handler, which they can reply to;
- the photos and documents, which they can add to while the claim is open;
- the claim's details as they declared them.

The bell in the account header and the signed-in public header shows updates across the account. The Overview gets its Open claims card. Claims centre rows become links.

**Why:** it's the end of the phase's payoff shot ("watch it appear on the dashboard and in the tracker"). Damion wants the customer to see as much detail as possible, with a seamless experience (1 Dec 2026). The page answers "what's happening with my claim?" without a phone call. 6.10 then gives handlers the other side: status moves, the settlement, replies and notifications.

## What exists already

- **Tables** (4.2), all in `src/server/db/schema/claims.ts` and `notifications.ts`, with no migration needed for the structure:
  - `claim_events` is append-only, with `visibility` `customer | internal`. Its types are `submitted`, `status_changed`, `details_checked`, `note`, `file_added`, `settlement_scheduled` and `settlement_paid`.
  - `claim_messages`: `sender_kind` `customer | staff`, a body of 1–2,000 characters, and `read_at`.
  - `claim_settlements`: one per claim. Approved, excess and payout in pence, payee name, account last 4, `scheduled | paid`, `expected_on` and `paid_at`.
  - `notifications`: user, `type` (`area.verb`), title, body, an in-app `link_path`, and `read_at`. Indexed on `(user_id, read_at)`.
- **Reads:**
  - `getMyClaim` in [claims.ts](../../../src/server/data/claims.ts) already returns a claim with its customer-visible events only, but by id.
  - `getMyClaimsCentre` builds the open and past rows. `getMySubmittedClaim` serves 6.5's Submitted page.
- **Files** (4.10, 6.5):
  - `createUpload` accepts claim files while the claim is `draft`, `received`, `assessing` or `approved`.
  - `deleteMyFile` refuses anything after draft.
  - `listMyClaimFiles` and `getMyFileUrl` serve thumbnails and PDFs.
  - 6.5's `UploadZone`, `PhotoGrid`, `DocumentList` and `use-claim-uploads`.
- **Headers:**
  - `AccountShell` has no bell (6.1 kept it hidden until it does something).
  - The public `SiteHeader` shows a bell to everyone that links to `/account/notifications`, a page that doesn't exist.
  - `useSessionHint` asks the uncached `/api/session-hint` whether anyone is signed in.
- **The seed** (`scripts/seed/builders.ts`) already writes full histories:
  - status changes, and an internal "Policy and cover checked." note;
  - `settlement_scheduled` and `settlement_paid` events, with settlements;
  - one staff message and one customer reply per assessed claim;
  - a `claim.updated` notification per status move.

  Its notifications link to `/claims/{uuid}`, which doesn't exist. Its declined claims have no reason.
- **Statuses:** `OPEN_CLAIM_STATUSES` (`received`, `assessing`, `approved`) in `src/server/account/constants.ts`. The Claims centre's badge labels in `ClaimsCentre.tsx` say "In review" and "Settled", where the frames say "Being assessed" and "Paid".
- **Figma:** all frames from the [6.6 brief](06-figma-brief.md) are drawn (see **Sources**).

## Decisions

1. **The route** is `/account/claims/$reference` (`account_.claims_.$reference.index.tsx`, so the step routes don't nest under it).
   - Only the customer's own claim. Anyone else's, or an unknown reference, gives the account 404.
   - **A draft** redirects to its resume step (6.5's `draftHref` rule).
   - `claimStatuses` is exactly `draft`, `received`, `assessing`, `approved`, `declined` and `settled` (`values.ts`), so the page and tracker cover every value. A test fails if the list grows without a title row.
   - **A submitted claim's step routes** (`/incident`, `/what-happened`, `/documents`, `/review`) now redirect here, instead of to `/submitted`.
   - The **Submitted page** stays as the moment right after submit. It gains a "Track your claim" button next to "Back to claims". *(my call)*
   - Pages send `private, no-store`, as the other account pages do.

2. **One read for the page: `getMyClaimPage({ reference })`** in `claims.ts`. It returns:
   - the claim's status, product, policy line (`claimPolicyLine`), the details card's fields, the third parties and the policy's excess (`excessParts`, as 6.5);
   - the customer-visible events, oldest first;
   - the settlement, if there is one;
   - the messages, oldest first, each with sender kind, the staff sender's display name, the body, `createdAt`, and `isNew` (a staff message with `read_at` empty);
   - the handler's display name (`assigned_handler_id` → `staff_members.display_name`), or null;
   - the files (as `listMyClaimFiles`, with thumbnail links);
   - `lastUpdatedAt`, the newest of the claim's `updated_at`, its newest customer-visible event, its newest message and its newest ready file. *(my call: "Last updated" should move when anything the customer can see changes)*

   Internal events never leave the server. Staff user ids aren't returned, only display names.

3. **The heading** follows the frames:
   - overline "Claim KRB-C-20931";
   - the state's title;
   - the policy line;
   - "Last updated 25 Sep 2026 at 09:12" (London time);
   - the status badge.

   | Status | Title | Badge |
   |---|---|---|
   | received | We've received your claim | Received (info) |
   | assessing | Your claim is being assessed | Being assessed (info) |
   | approved | Your claim is approved | Approved (success) |
   | declined | We can't pay this claim | Declined (neutral) |
   | settled | Your claim is complete | Paid (success) |

   **One label map** for statuses moves to `src/features/claims/status-labels.ts`. The Claims centre, the claim page and the Overview card all use it, so "In review" and "Settled" become "Being assessed" and "Paid" everywhere (the frames win). A declined badge goes neutral, as the frames draw it.

4. **The tracker ("Claim progress")** has four stages: Claim received · Being assessed · Decision · Paid.
   - **Done stages** show a tick and the time they happened, from the first customer-visible event that reached them:
     - received: the `submitted` event;
     - assessing: `status_changed` to `assessing`;
     - Decision: `status_changed` to `approved` or `declined`, shown as "Approved" or "Declined" under the stage;
     - Paid: the `settlement_paid` event, or else `status_changed` to `settled`.

     A stage skipped in the data (a claim moved straight from received to approved) shows as done with no time.
   - **The current stage** shows "Current stage". **Later stages** are grey with their line: "We'll tell you our decision." and "Your agreed payout is sent."
   - **A declined claim** stops at Decision, with no Paid stage.
   - **The line under the tracker:**

     | Status | Line |
     |---|---|
     | received | "An assessor normally picks it up within 1–2 working days." |
     | assessing | "{Handler} is reviewing it. We'll message you if we need anything." Without a handler: "We're reviewing it. …" |
     | approved | "Your payout of £1,490.00 is scheduled for 10 Oct 2026." Without a settlement row yet: "We'll confirm your payout shortly." |
     | declined | The reason, then "If you disagree, reply below and we'll look again." |
     | settled | "We paid £1,490.00 on 9 Oct 2026." |

   - **The decline reason** is the `note` on the customer-visible `status_changed` → `declined` event. 6.10 makes it required when a handler declines. When it's missing (older data), the line is "We've sent you a message explaining why." *(my call)*
   - The frames also show the reason as a handler message. That's 6.10's job (a decline writes both). This page shows only what's in the data.
   - **Layout:** on web, the tracker and settlement are on the right; on mobile, the tracker comes first.

5. **Activity** is a dated list, newest first, built from:
   - customer-visible events;
   - staff messages ("{Name} sent you a message");
   - files the customer added after submit.

   | Source | Line |
   |---|---|
   | `submitted` | Claim submitted |
   | `status_changed` | Claim is being assessed / Claim approved / Claim declined / Claim complete |
   | `file_added` | You added 2 photos (or "1 document", or "2 photos and 1 document") |
   | `settlement_scheduled` | Payout scheduled for 10 Oct |
   | `settlement_paid` | Payout paid |
   | `note` (customer-visible) | the note's text |
   | staff message | {Name} sent you a message |

   - Each line shows its date, and also its time when the source has one worth showing (events and messages). File lines show the day only, as the frames draw.
   - The first 5 lines show. "Show all activity" expands the list in place.
   - The customer's own messages aren't listed; they're in the thread.

6. **Files added after submit write a `file_added` event.**
   - When `confirmUpload` makes a claim file `ready` and the claim isn't a draft, it inserts a `claim_events` row in the same transaction: type `file_added`, visibility `customer`, the customer as actor, and a note of `photo` or `document`.
   - Activity groups the same day's `file_added` events into one line. The tile shows "Added 25 Sep".
   - This also tells 6.10's handler that new evidence arrived.
   - Files added while the claim was a draft write no event: they're part of the submission.
   - **Which day** (my call): both the activity line and the tile's "Added {day}" use the London day of the file's `confirmed_at`. The event's `created_at` is the same moment, since both are written in one transaction. The tile shows "Added" only on a file confirmed after `submitted_at`, so files from the draft, and from before this slice, show nothing.

7. **The settlement card** shows once a `claim_settlements` row exists:
   - Approved amount, minus "Your excess", then "Your payout" as the large figure;
   - "Paid to {payee name} ····{last 4}";
   - "Expected by 10 Oct 2026" (scheduled) or "Paid on 9 Oct 2026" (paid);
   - "Your excess is taken off the approved amount."

   No settlement row means no card. That covers every claim before approval, and every declined claim.

8. **Messages** follow the frames:
   - The header is "Your conversation with {Handler}", or "Your conversation with our claims team" with no handler.
   - Each day gets a date separator.
   - Staff messages are on the left, headed "{Name} · Claims handler". A staff sender whose account is gone shows "Claims handler".
   - The customer's messages are on the right, headed "You".
   - New staff messages carry a "New" pill.
   - **Empty:** "Your handler will message you here. You can also send a message now."
   - **Bodies render as plain text,** keeping line breaks, never as HTML.
   - **The composer**, while the claim is `received`, `assessing`, `approved` or `declined`:
     - a "Your message" text area, "Up to 2,000 characters", and Send;
     - the counter appears near the limit ("1,950 / 2,000"), turns to an error over it, and Send is disabled;
     - a blank or whitespace-only message can't be sent.
   - **Sending is optimistic.** The message appears at once, dimmed, with "Sending…". On success it settles. On failure it shows "Not sent. Try again", and the retry resends the same idempotency key.
     - The page makes the key with `crypto.randomUUID()` when Send is pressed, as the claim steps do. It keeps the key with that pending message, so a retry can't make a second row. *(my call)*
     - A refusal for the rate limit says "You've sent a lot of messages. Try again in a few minutes." and offers no retry. A network failure or a 5xx shows "Not sent. Try again".
   - **Settled:** the composer is replaced by "This claim is closed. For anything new, start a claim." and a "Start a claim" button to `/account/claims/new`.

9. **`sendMyClaimMessage({ reference, body })`**, in a new `claim-messages.ts`, is a `defineWrite` with `idempotent: { action: "claim.message" }` and a rate limit of 30 per hour per user. *(my call: generous for a real conversation, but stops a script)*
   1. Look up the customer's own claim. Not theirs: `NOT_FOUND`.
   2. Refuse a draft or settled claim with "This claim is closed to new messages."
   3. Trim the body. Refuse it if empty or over 2,000 characters.
   4. Insert a `claim_messages` row: `sender_kind = 'customer'`, the customer as sender.
   5. Return the message as the page shows it.

   It writes no audit row (the message is its own record) and no notification (the customer sent it). 6.10 notifies the customer when a handler replies, and shows customer messages to the handler.

10. **Reading marks things read.** `markMyClaimSeen({ reference })` is a write the page calls once after it loads. It sets `read_at = now()` on:
    - the claim's unread staff messages;
    - the customer's unread notifications whose `link_path` is this claim's page.

    The "New" pills stay on screen until the next visit, so the customer can see what was new. *(my call)*
    - **Mid-visit messages** (my call): `isNew` comes from the server (`read_at` empty).
      - The page keeps the ids it has shown as New in client state for the visit, so a pill survives the 30-second reloads.
      - After any reload that brings a staff message with `isNew`, the page calls `markMyClaimSeen` again. The message shows New and the bell clears, both because the customer had it on screen.
      - `markMyClaimSeen` takes `{ reference, upTo }`, the newest staff message's `createdAt` the page has rendered. It marks only messages up to then, so a message that lands between the read and the write stays unread.

11. **Photos and documents** reuse 6.5's components:
    - **Counters** ("4 of 10", "1 of 5"), thumbnails, and PDF rows named `Document_{n}_{reference}` (6.5's rule; filenames aren't stored, so not "repair-estimate.pdf" as the frames show).
    - **No remove,** and a line under the section: "Files can't be removed after you submit your claim."
    - **"Add photos" and "Add documents"** show while the claim is `received`, `assessing` or `approved`, the statuses `createUpload` accepts. A declined or settled claim shows the files only.
    - **Uploading, refused and limit states** are 6.5's: "This claim has 10 photos, the most we can take."
    - Each file added after submit shows "Added {day}" under it.
    - Left-over `pending` rows from a closed tab show as "This upload didn't finish", as in 6.5. They can't be removed after submit, so they're hidden once the claim is submitted. *(my call: the daily cleanup already expires them; showing an undismissable broken tile helps no one)*

12. **"Your claim details"** is collapsed behind "Show details" / "Hide details". It holds:
    - the incident type;
    - date and time;
    - place;
    - statement;
    - the chips that are on;
    - "Police notified: No" or the reference;
    - other parties (name and registration, or name for home);
    - "Your excess: £350".

    Always shown: "To change these, send a message to your handler." Read-only.

13. **Keeping the page fresh.** *(my call, for "seamless")* While the tab is visible, the page reloads its data every 30 seconds and when the tab regains focus. That's TanStack Router's `invalidate`, with `getMyClaimPage` behind it. A message being written is kept: the composer is local state. No sockets. 6.10's moves show up within half a minute.

14. **The bell**, in `AccountShell` and in `SiteHeader` when signed in:
    - **The count:** a badge with the number of unread notifications, shown as "9+" above 9. With none unread, there's no badge.
      - The account shell gets it from its loader.
      - The public header gets it from `/api/session-hint`, which now returns `{ signedIn, unread }`. The endpoint stays uncached, and the cached HTML is unchanged.
    - **Signed out,** the public header shows no bell. *(my call: it led to a page that doesn't exist, and there's nothing to show)* Its slot keeps its width while the hint loads, so nothing jumps (6.1, decision 8).
    - **Opening it** loads `listMyNotifications()`: the newest 10, each with title, body, link, age and unread.
      - Web and tablet: a 360px dropdown under the bell.
      - Mobile: a full-width sheet with a close button. It uses `Dialog`'s sheet presentation, as the site menu does.
    - **Contents:**
      - "Updates", and "Mark all as read" (`markMyNotificationsRead({})`);
      - the list, scrolling inside the panel;
      - "No updates yet. We'll let you know here when something changes." when empty.
    - **An item** shows an icon by type and an unread dot:
      - `claim.message` → message;
      - `claim.paid` → card;
      - other `claim.*` → document;
      - `payment.*` → card;
      - `policy.*` → document.

      Clicking it marks it read (`markMyNotificationsRead({ ids: [id] })`) and goes to its `link_path`. Unread items have the tinted background.
    - **Ages:** "2h ago" under a day, otherwise "26 Sep".
    - **The account header's count** refreshes with the claim page's 30-second reload, and on any account page when the tab regains focus.
    - **Removed:** `notificationsLink` and its `/account/notifications` href. The bell is a button now, not a link.

15. **Notifications this slice writes:**
    - **`claim.received`** is inserted in `submitMyClaim`'s transaction (6.5). Title "We've received your claim", body "Claim {reference} was submitted.", link `/account/claims/{reference}`. Real claims then reach the bell before 6.10. *(my call)*
    - **The other types the frames show** (`claim.updated`, `claim.message`, `claim.paid`) are written by 6.10's handler actions. Its spec should copy this slice's titles:
      - "Your claim has an update" / "{reference} is now {being assessed | approved | declined}."
      - "You have a new message" / "{Name} replied to {reference}."
      - "Your payout was paid" / "{amount} was paid for {reference}."
    - **A small helper, `notify(tx, { userId, type, title, body, linkPath })`,** in `src/server/notifications/notify.ts`. 6.10 reuses it. It only inserts: email and SMS stay with the 4.11 jobs.

16. **The seed and the dev data:**
    - **Link fix:** the seed's notifications link to `/account/claims/{reference}`.
    - **Seed types match decision 15:**
      - `claim.received` at submit;
      - `claim.updated` per move, with the new copy;
      - `claim.message` for the staff message;
      - `claim.paid` at payout.
    - **A declined claim gets a reason** on its `status_changed` event, picked from a short list (for example "The damage happened before your cover started.", "The policy doesn't cover wear and tear.").
    - **A data migration** rewrites existing `/claims/{uuid}` links in `notifications` to `/account/claims/{reference}`, joining `claims` on the id. `dev` (which is also staging) then works without a rebuild.
      - A link whose claim no longer exists becomes `/account/claims`, the Claims centre, rather than a 404. *(my call)*
    - The new seed types and decline reasons arrive on `dev` at its next rebuild ([dev-database.md](../../dev-database.md) B).

17. **The Overview's Open claims card** (frames `304:9186`, `304:9300`) is the fourth stat card:
    - "Open claims", the count of `received`, `assessing` and `approved` claims;
    - the newest one's reference and status badge;
    - "{n} new message(s)" when open claims have unread staff messages;
    - "View claims" to `/account/claims`.

    With none: "0" and "Nothing open", and the card stays. It comes from a small `getMyOpenClaimsSummary()` read alongside the Overview's others. When the customer has no policies, the stat row isn't shown (6.1), so neither is this card.

18. **Claims centre rows** (frame `304:9402`) for submitted claims, in progress and past, become links to the claim page. Each row has:
    - the reference;
    - the policy line;
    - "Updated {day}";
    - the status badge;
    - a "New message" pill when the claim has an unread staff message;
    - a chevron.

    `getMyClaimsCentre` adds `policyLine`, `updatedAt` (decision 2's rule) and `hasNewMessage` to `ClaimRow`. Draft cards don't change.

19. **Car and home share everything.** Only the policy line, the chips and the other-party fields differ (frame `304:5035`).

## In scope

- The claim page and its route, with redirects from a submitted claim's steps, and "Track your claim" on the Submitted page.
- `getMyClaimPage`, `sendMyClaimMessage`, `markMyClaimSeen`, `listMyNotifications`, `markMyNotificationsRead`, `getMyOpenClaimsSummary`, and the extended `getMyClaimsCentre` and `/api/session-hint`. All joined to the 4.5 permission suite.
- `file_added` events from `confirmUpload` after submit.
- The bell in both headers, the Open claims card, and linked Claims centre rows.
- The shared status labels.
- The `notify` helper, and the `claim.received` notification on submit.
- Seed changes, plus a data-only migration for existing notification links.

## Out of scope

- Everything staff do: moving statuses, settlements, replying, decline reasons, and the notifications for those (6.10).
- Emails or SMS for messages and notifications (4.11 jobs, wired by 6.10).
- A full notifications page, and notification preferences.
- Changing claim details after submit (the customer asks in a message).
- Live push (sockets or server-sent events): polling is enough for a demo.

## Tests

| Layer | What |
|---|---|
| Unit | The tracker's stage model from a status and its events: every status, a skipped stage, declined stopping at Decision, Paid from `settlement_paid` or else `settled`. Activity lines from events, staff messages and grouped `file_added`, newest first. Status labels. Notification icon by type, and the age format. `lastUpdatedAt` takes the newest visible change |
| Integration | `getMyClaimPage`: returns only the customer's own claim (others `NOT_FOUND`), never `internal` events or staff user ids, includes the settlement, messages with display names, and `isNew`. A draft is reported as one, for the redirect. `sendMyClaimMessage`: stores a trimmed customer message; the same key twice makes one row; refused on a draft, a settled claim, another customer's claim, an empty body and 2,001 characters; rate-limited. `markMyClaimSeen` marks only this claim's staff messages and its own notifications, and only the customer's. `confirmUpload` after submit writes one `file_added` event, and on a draft none. `submitMyClaim` writes one `claim.received` notification, and a replay none. `listMyNotifications` and `markMyNotificationsRead` are scoped to the user (all, or the given ids). `/api/session-hint` returns the unread count signed in, and nothing personal signed out. The link-path migration rewrites old links and leaves others. The permission suite covers every new function |
| Component | Tracker renders `claim_events` in order with the right status labels, for each status (phase gate). Claim page per status from fixtures: titles, the line under the tracker, settlement card shown only with a settlement, the composer hidden when settled and shown when declined, Add files hidden when declined or settled. Messages: empty state, "New" pill, a `<script>` body rendered as text, counter and over-limit, optimistic Sending… then sent, a failure showing "Not sent. Try again" and a retry. Details card expands. Bell: badge count and "9+", dropdown list with unread and read items, empty state, Mark all as read, mobile sheet. Overview card with open claims, with a new message, and with none. Claims centre rows as links with the pill |
| E2E | Seeded customer with an assessing claim: the Overview shows Open claims with "1 new message" → the bell shows unread → open the claim → tracker at Being assessed, messages with New → send a reply → it shows → back on the Claims centre the pill has gone. A submitted claim from 6.5's journey: Submitted page → Track your claim → Received → add a photo → Activity shows "You added 1 photo". A settled seeded claim shows the settlement card and no composer. axe on the claim page (each status reached in the seed), the bell open, and the Overview at 390, 768 and 1440px. Runs locally against `dev`, as 6.5's did (uploads need R2) |

## Done when

- A customer can open any of their sent claims, follow its progress, read and reply to messages, add files while it's open, and see the settlement once there is one.
- The bell shows and clears their updates in both headers; the Overview and Claims centre show open claims and new messages.
- The tests above pass in `ci`, and the E2E passes locally against `dev`.
- Preview manual check by Damion, including a phone.

## Notes for the plan

- Name the route `account_.claims_.$reference.index.tsx`. A plain `$reference.tsx` would become the parent layout of the step routes.
- `tsr generate` will drop the `Register` block from `routeTree.gen.ts` again. Re-append it.
- Reuse `claimPolicyLine`, `policyTitle` and `excessParts` (`summaries.ts`, `policy-labels.ts`), 6.5's upload components and hook, and `Dialog`'s sheet.
- Data modules export only reads and writes (6.5's note), so the `notify` helper lives outside `src/server/data`.
- Check which `site.browser.test.tsx` and `account-shell.browser.test.tsx` assertions change with the bell (the public bell's link is asserted today).
- The data migration must be safe to run twice and on an empty table. It touches only rows matching `^/claims/[0-9a-f-]{36}$`.
- Don't run component tests or the build while `vp dev` is up.
- Before running the E2E, check port 3000 for an old `vp dev`.

## Notes from the build

- **Where the code is:**
  - The reads are in `claims.ts`: `getMyClaimPage` (it also returns `readAt`, the server's time before its reads) and `getMyOpenClaimsSummary`. `sendMyClaimMessage` and `markMyClaimSeen` are in `claim-messages.ts`, and the bell's functions in `notifications.ts`.
  - `notify()` and `claimPagePath()` live in `src/server/data/notification-rows.ts`, not `src/server/notifications/notify.ts`. A lint rule lets only `src/server/data/` touch the tables, and `*-rows.ts` is where helpers that run inside another write's transaction go (as with `job-rows.ts`). 6.10 imports them from there.
  - The page is `ClaimPage` (with `ClaimTracker`, `ClaimActivity`, `SettlementCard`, `ClaimDetailsCard`, `ClaimMessages` and `ClaimFiles`). The model is `claim-page-model.ts`, the labels are `status-labels.ts`, and the route is `account_.claims_.$reference.index.tsx`.
  - The bell is `src/components/site/NotificationBell.tsx`, and its server functions are in `src/features/notifications/server.ts`.
- **"Seen" reaches up to the server's read time,** not the newest staff message. Otherwise a status update that came after the last message would stay unread, though the page showed it. The page marks again only when a refresh brings something new (`lastUpdatedAt` moves). The server also caps the cutoff at its own now, and compares at millisecond precision, since the column keeps microseconds and the page's dates don't. A notification that arrives after the page's read stays unread.
- **The account header's bell asks for its own count after the page loads** (`countMyUnreadFn`), rather than "from its loader" as decision 14 said. Every account route renders the shell, and each would have needed the number passed in. The public header's bell takes its first count from the session hint. A session still owing its 2FA code gets 0.
- **The bell is one component,** and CSS turns its panel into a full-width sheet under 768px. It handles Escape, clicking outside and returning focus to the bell itself. There's no focus trap in the phone sheet.
- **A sent message returns `createdAt` as an ISO string** (`SentMessage`): a write's result is JSON, because a replay returns the stored copy.
- **The claim page shows only ready files.** A pending or refused row can't be removed after submit. Refused uploads are cleared on the page only ("Dismiss"). "Add photos" and "Add documents" are plain buttons, as Figma `304:4987` draws, with no drop zone. The files section starts afresh when a refresh brings a file from another tab.
- **From Damion's phone check on the preview** (1 Dec 2026):
  - A received claim had "Being assessed" as its current stage. Figma `304:4983` makes "Claim received" the current stage, with its time, and "Being assessed" a stage to come ("An assessor reviews it."). The model now follows the frame.
  - On a phone the account header spread its row out, so the bell sat mid-row. It now sits beside the avatar.
- **A claim with no files** says "No photos added" and "No documents added", as 6.5's Review does. The counters ("0 of 10") show only while more can be added: received, being assessed or approved (Damion's check on `localhost`, 1 Dec 2026).
- **Claims centre rows follow Figma `304:9402`:** reference, policy line, "Updated {day}", status, pill and chevron. They no longer name the incident type.
- **The seed's additions draw from a per-claim fork** of the random stream (`claim-page:{reference}`). Extra draws on the main stream moved every later value, and left the 50-customer seed with no policy changes. The per-move notification keeps its main-stream draw. Settled's becomes `claim.paid`, with the payout filled in once the settlement is made.
- **Migration `0032`** rewrites notification links only. Staging's current code doesn't read notifications, so it's safe to run on `dev` at any time.
- **The E2E's handler side** is written by `e2e/db.ts`'s `sentClaim`, which only touches the spec's own account, since staff tools come in 6.10.
- **Checkpoint reviews** (Sonnet, after Tasks 3 and 7) found nothing Critical or Important. Fixed from them:
  - the notification cutoff, and capping a future cutoff at now;
  - the server's read time;
  - the files section's refresh;
  - the tracker's "Completed" / "Not reached yet" for screen readers;
  - the details toggle's `aria-controls`.
- **Deferred minors:**
  - A failed mark-seen waits for the next change before it tries again.
  - A refused send (closed or empty) counts toward the 30-an-hour limit.
  - A refresh can briefly show a sending bubble beside the server's copy.
  - A new staff message that arrives on refresh isn't announced (no live region).
  - The page's files come from their own read, a moment apart from the rest of the page.
- **Found, not fixed:** the footer's and landing's "Track a claim" (`trackClaimLink`) still points at `/claims/track`, which doesn't exist. `/account/claims` is the natural target now.

## Commit message

`feat: a claim page with its progress, settlement, messages with the handler and files added after submit, plus the account bell and open claims on the Overview`

## Sources

- The [6.6 Figma brief](06-figma-brief.md) (1 Dec 2026).
- The Figma agent's 6.6 frames (High Fidelity Wireframes page `32:15957`):
  - **Claim page:**

    | State | Web | Tablet | Mobile |
    |---|---|---|---|
    | Received | `304:4975` | `304:4979` | `304:4983` |
    | Being assessed | `304:4987` | `304:4991` | `304:4995` |
    | Approved | `304:4999` | `304:5003` | `304:5007` |
    | Declined | `304:5011` | `304:5015` | `304:5019` |
    | Settled | `304:5023` | `304:5027` | `304:5031` |

    Home, Being assessed, Web: `304:5035`.
  - **Claim details expanded:** Web `306:6586`, Tablet `306:6608`, Mobile `306:6627`.
  - **Messages:**

    | State | Web | Tablet | Mobile |
    |---|---|---|---|
    | Typing | `304:5555` | `304:5587` | `304:5614` |
    | Sending | `304:5641` | `304:5678` | `304:5710` |
    | Couldn't send | `304:5742` | `304:5777` | `304:5812` |
    | Over the limit | `304:5847` | `304:5875` | `304:5903` |

  - **Adding files:**

    | State | Web | Tablet | Mobile |
    |---|---|---|---|
    | Uploading | `304:5931` | `304:5989` | `304:6045` |
    | Added | `304:6106` | `304:6159` | `304:6212` |
    | At the limit | `304:6265` | `304:6320` | `304:6375` |

  - **Bell:**

    | State | Web | Tablet | Mobile |
    |---|---|---|---|
    | Some unread | `304:5039` | `304:5108` | `304:5177` |
    | All read | `304:5244` | `304:5308` | `304:5372` |
    | Empty | `304:5432` | `304:5466` | `304:5500` |

    Public header signed in: Web `304:5530`.
  - **Overview, Open claims:** open with an unread message Web `304:9186`, Tablet `304:9224`, Mobile `304:9262`; none open Web `304:9300`, Tablet `304:9334`, Mobile `304:9368`.
  - **Claims centre rows:** Web `304:9402`, Tablet `304:9428`, Mobile `304:9454`.
- **Where this spec differs from the frames:**
  - PDF names follow 6.5's `Document_{n}_{reference}`, not "repair-estimate.pdf".
  - The decline reason shows in the tracker from the event's note. The handler message the Declined frame also shows is written by 6.10.
- Earlier: Figma Claims – Web `37:29813` (Track status `157:14050`), the account shell `177:2850`, and Overview `258:3608`.
- [phase.md](phase.md) row 6.6 and the testing rows; [04-claims-start.md](04-claims-start.md); [05-claims-submit.md](05-claims-submit.md); [10-uploads.md](../04-data-auth/10-uploads.md).
