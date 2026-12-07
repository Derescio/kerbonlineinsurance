# 6.10 Staff claims console

**Status:** done (E2E passed locally on `dev`, 6 Dec 2026; preview checked by Damion on a laptop and a phone, 7 Dec 2026). Approved by Damion, 6 Dec 2026 (pick-up queue with admin reassign; the handler records the payout; workload by filtering the queue). Figma drawn 6 Dec 2026 (frames below).
**Phase:** 06-account-claims

## Goal

A claims handler (or an admin) opens **`/staff/claims`** in 6.8's staff console and works the claims customers have sent:
- **Queue:** the sent claims, filtered by owner (Unassigned, Mine, everyone, or a named handler for admins) and by status.
- **Pick up:** "Assign to me" takes an unassigned claim; an admin can reassign any open claim to a named handler.
- **Claim page** (`/staff/claims/KRB-C-00042`): the customer's account of what happened, third parties, photos and documents, the customer and policy, and one timeline of everything, internal notes included.
- **Decide:** approve, decline with a reason, or reopen a declined claim; each move follows a new rulebook, `src/features/claims/status.ts` (decision 10).
- **Talk:** reply to the customer (the 6.6 thread), and add internal notes the customer never sees.
- **Pay:** record the settlement (approved amount, excess, payout, payee, expected date), then "Mark as paid", which settles the claim.

The customer sees every visible change in the 6.6 tracker, the bell, and an email for each status change. Every staff change is audited. Staff sign-in lands here.

**Why:** it's the other half of the phase's payoff shot. 6.5 lets a customer send a claim and 6.6 shows them its progress, but nothing moves it except the seed. 6.6 left 6.10 the handler's side: status moves, the decline reason, replies, settlements, and the notifications for them. The E2E proves the whole loop: a customer submits, a handler approves and pays, the customer's tracker shows it.

## Approaches

- **Assignment: pick up from a shared queue, admins reassign** (chosen, Damion, 6 Dec 2026). Anyone with claims access presses "Assign to me"; an admin can hand any open claim to a named handler. Simple, fits a small team, and gives the tracker's "{Handler} is reviewing it" a real name.
  - *An admin hands out every claim:* rejected; nothing moves while no admin is around, and it needs an inbox of its own.
  - *No assignment:* rejected; the tracker's handler line and any view of workload go.
- **Payout: the handler records it** (chosen, Damion, 6 Dec 2026). The handler enters the settlement on an approved claim, then marks it paid. Every money step is a person's audited action, which is honest for a demo with no bank connection.
  - *A daily job pays it on the expected date:* rejected; no person stands behind the money, and the E2E would have to fake the date.
  - *Approving schedules and settles at once:* rejected; the tracker would never show "scheduled", which 6.6's settlement card was built for.
- **Workload: filter the queue by handler** (chosen, Damion, 6 Dec 2026). An admin picks a handler in the owner filter to see what they have open. No page per handler (6.8b's open question): `/admin/users/$id` would be a new frame and page for what a filter answers.
- **One console for `/staff` and `/admin`** (my call, Damion agreed with the playback, 6 Dec 2026). `StaffConsole` moves from the `/admin` layout up to the shared `_staff` layout, so the claims pages and the admin tools share one sidebar. A separate handler app would duplicate the console; claims under `/admin` would be wrong, since handlers aren't admins.

## What exists already

- **Tables** ([claims.ts](../../../src/server/db/schema/claims.ts)):
  - `claims`: `status` (`draft`, `received`, `assessing`, `approved`, `declined`, `settled`), `assigned_handler_id` (to `staff_members`, nothing sets it yet), `claimed_amount_pence` (6.5 left it for the handler), `version` (bumped by 6.8b's deactivation, checked by nobody yet), `submitted_at`. Indexed separately on `status`, `created_at` and `assigned_handler_id`; the phase row's combined `(status, created_at)` index was never built.
  - `claim_events`: append-only (a trigger refuses UPDATE). `type` (`submitted`, `status_changed`, `details_checked`, `note`, `file_added`, `settlement_scheduled`, `settlement_paid`), `visibility` (`customer` or `internal`), `from_status`, `to_status`, `note`, `actor_user_id`.
  - `claim_messages`: the thread; `sender_kind` `customer` or `staff`, `body` 1–2,000 characters, `read_at` (today set only on staff messages, when the customer reads them).
  - `claim_settlements`: one per claim; `approved_amount_pence`, `excess_pence`, `payout_pence` (a check holds payout = max(approved − excess, 0)), `payee_name`, `account_last4`, `status` (`scheduled`, `paid`), `expected_on`, `paid_at`, `approved_by` (to `staff_members`).
  - `policies`: `compulsory_excess_pence` + `voluntary_excess_pence` are the policy's excess.
- **Staff reads** ([claims.ts](../../../src/server/data/claims.ts), [files.ts](../../../src/server/data/files.ts)), all `claims.read_all`, never on the staff member's own claims (`assertNoConflict`):
  - `staffListClaims({status, limit, offset})`: offset paging, newest first, **drafts included**.
  - `staffGetClaim({claimId})`: the claim with every event, writing `claim.viewed` in the same transaction.
  - `staffListClaimFiles`, `staffGetFileUrl` (writes `file.viewed`).
- **Permissions** ([permissions.ts](../../../src/server/auth/permissions.ts)): `claims.read_all` and `claims.update` for claims handlers and admins; `claims.update` is not used yet. Each role's list is written out in full (admin doesn't inherit).
- **6.6's customer side:** the tracker and its line read `claim_events` and `claim_settlements`; the decline reason is the `note` on the customer-visible change to `declined`; `notify(tx, …)` and `claimPagePath()` are in [notification-rows.ts](../../../src/server/data/notification-rows.ts); the page refreshes every 30 seconds (`use-live-refresh.ts`). 6.6 worded the notifications 6.10 writes (decision 15).
- **The tracker model** ([claim-page-model.ts](../../../src/features/claims/claim-page-model.ts)) takes the **first** decision event and the **first** decline note. A reopened claim breaks both (decision 12 fixes it).
- **6.8b's deactivation** unassigns open claims, bumps `version`, and writes an internal note "Returned to the queue: Sam Patel was deactivated".
- **The console** ([StaffConsole](../../../src/features/staff/StaffConsole.tsx)) is rendered by the `/admin` layout ([admin.tsx](../../../src/routes/_staff/admin.tsx)), with nav items for Reviews, Staff and Audit log from `StaffConsoleData.nav`. `/staff` is a placeholder page ("The staff area opens in 6.10"). The `_staff` guard handles guests, customers and 2FA.
- **Fresh session:** `requireFresh` and the "Confirm it's you" dialog (6.8b decision 8).
- **Jobs and email:** `insertJob` in [job-rows.ts](../../../src/server/data/job-rows.ts), templates in [registry.ts](../../../src/server/email/registry.ts) (`claim_received` is the model).

## Decisions

### Queue

1. **Routes:** `/staff/claims` (the queue) and `/staff/claims/$reference` (a claim), under the `_staff` guard. `/staff` redirects to `/staff/claims`. After sign-in, staff land on `/staff/claims` instead of `/account` (the guard sends a staff member who opens `/account` from the login page there; a redirect target they asked for still wins). Both pages are `private, no-store`.
2. **The console:** `StaffConsole` moves to the `_staff` layout, so `/staff/*` and `/admin/*` share it. The nav gains **"Claims"**, first, for anyone with `claims.read_all`, with a badge counting **unassigned open claims**. Order: Claims, Reviews, Staff, Audit log. A staff member with no claims access who opens `/staff/claims` sees "You don't have access to claims." (as 6.8's no-access card). `/admin` still opens Reviews.
3. **Drafts stay out** (my call, Damion agreed, 6 Dec 2026). The customer hasn't sent them, so there's nothing to act on, and staff would read what the customer hasn't agreed to share. `staffListClaims` never returns a draft; `staffGetClaim`, `staffListClaimFiles` and `staffGetFileUrl` treat a draft as not found.
4. **Filters,** in the URL (`?owner=&status=&cursor=`):
   - **Owner:** `unassigned` (the default), `mine`, `all`, and for admins any active handler by staff code (`?owner=H-004`). A handler sees the first three only. Tabs show counts for Unassigned and Mine (open claims only). The list, the counts and the nav badge all leave out the staff member's own claims.
   - **Status:** `open` (received, assessing, approved; the default), `received`, `assessing`, `approved`, `declined`, `settled` (labelled "Paid", as the customer sees it).
   - Sort: open statuses oldest sent first (the longest-waiting claim on top); `declined` and `settled` newest first.
5. **Keyset paging** (from 4.5): 25 a page, "Show more claims" appends the next page with the cursor `(submitted_at, id)` of the last row, so it stays fast deep into the queue and never repeats or skips a row. New migration: index `claims (status, submitted_at, id)`, instead of the phase row's `(status, created_at)` (never built), because the queue sorts by when the claim was sent (drafts are excluded anyway). The existing single-column indexes stay.
6. **Each row** shows: reference; product icon and incident type ("Car · Collision"); policy line ("KR24 BXL · Volkswagen Golf", 6.6's `policyLine`); customer's name; status badge (6.6's labels); handler's display name or "Unassigned"; "Sent 3 Dec, 14:02" and how long ago ("3 days"). **Flags:** "New message" when a customer message is unread by staff, and "New files" when a `file_added` event is newer than the claim's **last staff touch**: the newest `claim_events` row whose actor is staff, or staff message, whichever is later (my call, builder check). Both are worked out for the page's 25 rows only, by subqueries, so they don't touch the keyset order. On a phone the rows become cards.
7. **Freshness:** the queue and the claim page reload every 30 seconds while visible and on focus (6.6's `use-live-refresh`); a composer's text is kept.

### Claim page

8. **Layout** (from top):
   - **Header:** reference, status badge, product and incident type, handler ("Sam Patel (H-004)" or "Unassigned"), sent date, and the actions the rulebook allows now (decision 10).
   - **The customer and policy:** name, email, mobile, policy reference, cover level, policy dates and total excess, with a "Policy" line linking nowhere (staff have no policy page; my call: a handler needs to call or write to the customer, and these are what a claims file holds; every open is audited as `claim.viewed`).
   - **What happened:** incident time and place, description (plain text, line breaks kept), the chips, police details, third parties (6.4's fields).
   - **Photos and documents:** 6.5's grid and list; opening one asks for `staffGetFileUrl` (audited `file.viewed`). Files added after submit show "Added 25 Sep".
   - **Settlement card** once one exists (decision 14).
   - **Timeline:** everything newest first: customer-visible events, internal notes (shaded, "Internal"), and messages both ways, each with who and when. Staff names with codes; the customer as "Customer".
   - **Composers:** "Reply to customer" and "Add internal note", as two tabs on one box (my call: one box keeps a note from being sent to the customer by mistake, and the active tab is plain on the button: "Send reply" / "Add note").
9. **Opening the page** marks the customer's unread messages as read by staff (`read_at = now()`), in `staffGetClaim`'s transaction. This clears the queue's "New message" flag. (`read_at` on a customer message means "staff have read it"; on a staff message, "the customer has read it".)

### Status moves

10. **The rulebook** (`src/features/claims/status.ts`, pure, used by the page to show actions and by the server to refuse):

    | From | To | Action | Who |
    |---|---|---|---|
    | received | assessing | "Assign to me", or an admin assigning it | handler or admin |
    | assessing | approved | Approve | the assigned handler, or an admin |
    | assessing | declined | Decline (reason code and explanation) | the assigned handler, or an admin |
    | declined | assessing | Reopen (an internal note saying why) | the assigned handler, or an admin |
    | approved | settled | Mark as paid (a settlement must exist) | the assigned handler, or an admin |

    Every other move is refused; `settled` is final; `draft` is never a staff move. Acting on an unassigned claim other than assigning it is refused ("Assign it to yourself first."). `approved → declined` isn't a move, so a settlement only ever exists on an approved or settled claim and a reopen never meets one.
11. **Assigning:**
    - "Assign to me" on any **unassigned open** claim (received, assessing, approved) sets `assigned_handler_id`. On a `received` claim it also moves it to `assessing` (a customer-visible `status_changed` event), since picking a claim up is when assessment starts. On a claim returned to the queue (6.8b), it only assigns and the status stays. The nav badge and the Unassigned tab count all three statuses. (Builder check, my call.)
    - Assigning sends the `version` it saw and bumps it. Two handlers pressing at once: the claim row is locked, the second gets `CLAIM_CHANGED` (decision 22) and, on reload, sees the claim is taken.
    - **Reassign** (admins only, new permission `claims.assign` in `permissions.ts`, added to admin's list): a menu of active staff with `claims.update`, on any `received`, `assessing` or `approved` claim. Assigning a `received` claim this way moves it to `assessing` too. A handler can't take a claim someone else holds.
    - Each assignment writes an internal `note` event ("Assigned to Sam Patel (H-004) by Rosa Alvarez (H-001)", or "Sam Patel (H-004) picked this up").
12. **Declining and reopening:**
    - **Decline** opens a dialog: a reason from a fixed list (so Phase 9 can count them) and an explanation the customer reads (10–1,000 characters, required). Reasons (`CLAIM_DECLINE_REASONS` in `schema/values.ts`): `not_covered` "Not covered by the policy", `below_excess` "Below the excess", `outside_cover_dates` "Outside the cover dates", `not_enough_evidence` "Not enough evidence", `misrepresentation` "Details given were wrong", `duplicate` "Duplicate claim".
    - The explanation is the `note` on the customer-visible `status_changed` → `declined` event (the tracker shows it) and **also a staff message** in the thread, as 6.6 expects.
    - The code goes in a new column **`claim_events.reason`** (nullable; a check allows it only on a change to `declined` and only from the list). Older and seeded declines have none; Phase 9 counts them as "unknown". `data-contract.ts` gains the column.
    - **Reopen** opens a dialog asking for an internal note (required, 10–1,000; no reason code). It writes the customer-visible `status_changed` → `assessing` and the internal note. A declined claim keeps its handler; if that handler has been deactivated, only an admin sees Reopen, and the reopened claim goes back to the queue unassigned (my call, builder check).
    - **One bell for a decline:** the decline's staff message writes no `claim.message` notification of its own; the customer gets the `claim.updated` one and the email (my call, builder check).
    - **The tracker** (6.6's model) takes the **latest** decision event and the **latest** decline note, and a reopened claim shows Decision as still to come. Activity reads a move from `declined` to `assessing` as "Claim reopened".
13. **Approving** opens a short confirm ("Approve KRB-C-00042? Next you'll record the settlement."). It writes the customer-visible move; no amount yet.

### Settlement

14. **Record the settlement** on an `approved` claim ("Record settlement" in the header and in an empty settlement card). A dialog:
    - **Approved amount** (£, required, 1p to £1,000,000).
    - **Excess:** filled from the policy (compulsory + voluntary), editable, £0 or more.
    - **Payout:** worked out as approved − excess, never below £0, shown live; the database checks it again.
    - **Payee name:** the customer's name to start with, editable, 1–80 characters.
    - **Bank account ending:** the last 4 digits (exactly 4) of the bank account the payout goes to, which the handler gets from the customer. Never the card on file.
    - **Expected date:** today to 30 days ahead; defaults to 3 working days from today.

    **Payouts are bank transfer only** (Damion, 7 Dec 2026). Another team sends the money from Kerb's bank account to the account the customer gives the handler; the app never moves money, and Stripe only takes premiums. No cheques: a cheque has no account to record, and the customer would be told about a transfer that never happens.

    Saving writes `claim_settlements` (`approved_by` the actor), a customer-visible `settlement_scheduled` event, `claimed_amount_pence` (set to the approved amount if empty; my call: the data video needs an amount, and the handler's approved figure is the best one the claim has), and a notification.
15. **Correcting it:** until it's paid, "Edit settlement" opens the same dialog filled in. Saving updates the row and writes another `settlement_scheduled` event (the customer's Activity reads "Payout scheduled for 12 Oct" again, which is true; no new event type), a notification, and audit `claim.settlement_updated` with the old and new amounts.
16. **Mark as paid** (a confirm: "Mark £1,490.00 to J. Carter as paid?") records a payment made elsewhere, so it's allowed before the expected date too (my call). After it, the settlement can't be edited. settlement `status = paid`, `paid_at = now()`; the claim moves to `settled`; a customer-visible `settlement_paid` event and `status_changed` → `settled`; notification "Your payout was paid".
17. **Fresh session:** recording, correcting and paying call `requireFresh`, with 6.8b's "Confirm it's you" dialog and a retry on the same idempotency key. The other actions don't (my call, Damion agreed with the playback: these are the only actions that move money).

### Messages and notes

18. **Reply to customer:** inserts a `claim_messages` row (`sender_kind = staff`, the actor as sender, 1–2,000 characters, plain text). The customer's thread shows it with the staff member's display name. A reply doesn't need the claim assigned to you (my call: anyone answering a customer is better than no one), but is refused on your own claim and on a draft. Allowed in every sent status, `settled` and `declined` included.
19. **Internal note:** a `claim_events` row, type `note`, `visibility = internal`, 1–1,000 characters. Same rules as a reply.
20. Replies and notes **don't bump `version`** and aren't refused as stale: they add to the record rather than change the claim's state.

### Every write

21. **Server functions** in a new `src/server/data/claims-staff.ts` (the staff reads move there from `claims.ts`; my call, the file is already 793 lines):
    - Reads (`claims.read_all`): `staffListClaims({owner, status, cursor})`, `staffClaimCounts()` (for the tabs and the nav badge), `staffGetClaim({reference})` (by reference, the URL's key), `staffAssignableHandlers()` (admins).
    - Writes (`defineWrite`, each with an idempotency key): `staffAssignClaim` (`claims.update`, to yourself) and `staffReassignClaim` (`claims.assign`), `staffMoveClaim({claimId, version, to, reason?, note})` (approve, decline, reopen), `staffSaveSettlement`, `staffMarkPaid`, `staffReplyToClaim`, `staffAddClaimNote`.
    - Each write runs in one transaction: lock the claim row, check the conflict, the rulebook, the assignee and `version`; change; event(s); notification; email job; audit. Any refusal writes nothing.
22. **Stale edits:** state-changing writes send the `version` they saw. A mismatch answers `CLAIM_CHANGED`: "This claim changed while you were looking. Reload to see it.", with a Reload button (6.8's pattern). Each state-changing write bumps `version`.
23. **Audit actions** (new, entity `claim`, no personal data or message text in `changes`): `claim.assigned` (`{from, to}` staff codes, `to` null when a reopen returns it to the queue), `claim.status_changed` (`{from, to, reason?}`), `claim.settlement_recorded` (`{approved, excess, payout, expectedOn}` in pence), `claim.settlement_updated` (old and new amounts), `claim.paid` (`{payout}`), `claim.replied` (`{messageId}`), `claim.note_added` (`{eventId}`). `claim.viewed` and `file.viewed` stay.
24. **Notifications** (6.6's wording):
    - status change: `claim.updated`, "Your claim has an update" / "{reference} is now {being assessed | approved | declined}." A reopen says "being assessed".
    - settlement saved or corrected: `claim.updated`, "Your claim has an update" / "Your payout for {reference} is scheduled for {10 Oct}." (my call; 6.6 has no type for it)
    - reply (and the decline's message): `claim.message`, "You have a new message" / "{Name} replied to {reference}."
    - paid: `claim.paid`, "Your payout was paid" / "{£1,490.00} was paid for {reference}."
25. **Emails** (4.11 jobs, queued in the same transaction): a new `claim_updated` template for each customer-visible status change (being assessed, approved, declined, reopened, settled), naming the reference and the new status, with a link to the claim. No decline reason, amounts or message text in the email: those stay behind sign-in (my call). Replies and settlement changes get the bell only.
26. **The permission suite:** a customer is refused every new function; a claims handler is refused `staffReassignClaim` and `staffAssignableHandlers`; nobody can read or act on their own claim.

## Figma

Drawn 6 Dec 2026 from [10-figma-brief.md](10-figma-brief.md), on High Fidelity Wireframes `32:15957`, in 6.8's console with "Claims" first in the nav. Customer-visible items are on cards; internal ones on the sunken surface with a lock and "Internal".

| Screen | Web 1440 | Mobile 390 |
|---|---|---|
| Claims · Unassigned | `367:16041` | `367:16189` |
| Claims · Mine | `367:16250` | |
| Claims · Everyone, Sam Patel (admin) | `367:16398` | |
| Claims · Handler select open | `367:16546` | |
| Claims · Status select open | `367:16694` | |
| Claims · No unassigned claims | `367:16842` | |
| Claims · No matching claims | `367:16990` | |
| Claim · Received, unassigned | `367:17138` | |
| Claim · Being assessed | `367:17286` | `367:17434` |
| Claim · Internal note tab | `367:17495` | |
| Claim · Approved, no settlement | `367:17643` | |
| Claim · Approved, with settlement | `367:17791` | |
| Claim · Paid | `367:17939` | |
| Claim · Declined | `367:18087` | |
| Claim · Admin view (Reassign) | `367:18235` | |
| Approve · Confirm | `367:20626` | |
| Decline · Default, Validation errors, Reason select open | `367:20801`, `367:20999`, `367:21208` | |
| Reopen · Confirm | `367:21414` | |
| Record settlement · Default | `367:21548` | `367:21720` |
| Record settlement · Excess exceeds amount | `367:21932` | `367:22105` |
| Mark as paid · Confirm | `367:22318` | |
| Reassign · Admin | `367:22450` | |
| Confirm it's you · Over record settlement | `367:22663` | |
| Claim · Changed while viewing | `367:23249` | |
| Toasts · Assigned to you, Reply sent, Settlement saved, Marked as paid | `367:23396`, `367:23501`, `367:23631`, `367:23718` | |
| Claims · No access | `367:23802` | |
| Console menu · Open, Rosa Alvarez | | `367:23827` |

**Reading the frames** (my calls): status badges use 6.6's labels and tones (`status-labels.ts`), not the frames' greens; where the approved and paid frames say "not supplied in sample data", the build shows the same sections as Being assessed.

## In scope

- `status.ts` and its unit tests; `claims-staff.ts` with the reads moved from `claims.ts`; the permission suite rows.
- Migration: `claim_events.reason` with its check; index `claims (status, submitted_at, id)`. `CLAIM_DECLINE_REASONS`, `claims.assign`, the audit actions, the `claim_updated` email template.
- The console move to `_staff`, the Claims nav item and badge; `/staff`'s redirect; staff landing after sign-in.
- Routes `src/routes/_staff/staff/claims.tsx`, `claims.$reference.tsx`; UI in `src/features/staff/claims/`.
- 6.6's tracker model (latest decision, latest decline note, "Claim reopened").
- The seed: declined claims' events get a reason code (dev keeps its nulls until the next rebuild).
- The brief and `plan/figma.md` rows; `e2e.yml` runs the new spec.

## Out of scope

- A page per handler (decided above); bulk actions; staff editing the customer's account of the claim; staff adding photos or documents; SMS.
- Real payments: "Mark as paid" records a payment made elsewhere. Sending payouts from the app (a bank-transfer API such as Modulr or TrueLayer) would be its own slice.
- Cheque payouts (decision 14: bank transfer only).
- Claims on ended policies, and drafts in the staff tools (decision 3).
- Staff seeing or changing a policy.

## Tests

| Kind | What |
|---|---|
| Unit | Rulebook: every allowed move passes and every other move (each pair of statuses, `draft` both ways, anything out of `settled`) is refused; Mark as paid needs a settlement; the decline reasons list |
| Integration | Queue: drafts never listed or readable; owner and status filters; open oldest first and closed newest first; keyset paging reaches the end with no repeats or gaps; counts; your own claims never appear. Assign: unassigned received claim → assigned and assessing with an event, notification, email job and audit; a claim held by someone else refused for a handler; admin reassign writes the note and audit, a handler refused. Moves: each allowed move writes the claim, a customer-visible event, notification, email job and audit in one transaction; a refused move writes nothing; decline without a reason or explanation refused, with both writes the event's note and reason and a staff message; reopen writes the internal note. Stale `version` gives `CLAIM_CHANGED` and writes nothing. Two handlers assigning at once: one wins, the other gets `CLAIM_CHANGED`. Unassigned approved claim picked up stays approved. Settlement: payout worked out, `claimed_amount_pence` filled once, correction writes a second event and `claim.settlement_updated`, paid moves to `settled`; Mark as paid without a settlement refused; a not-fresh session refused. Reply and note on an unassigned claim allowed, not on your own. Opening a claim marks customer messages read and writes `claim.viewed`; a customer viewing their own claim writes none. Replays answer once. Customer refused every function |
| Component | Queue tabs, filters and counts; rows and flags; "Show more claims"; empty state. Claim page: actions follow status and role; Decline and Reopen validation; settlement payout shown live and never below £0; the composer's tabs and buttons; `CLAIM_CHANGED` alert; not-fresh opens Confirm it's you; no-access card. The tracker with a reopened claim |
| E2E | `e2e/staff-claims.spec.ts` in `e2e.yml`: a customer submits a claim through the steps; a fresh staff account (the staff recipe) finds it under Unassigned, assigns it to themselves, replies, approves, records the settlement and marks it paid; the customer's tracker shows Being assessed → Approved with the payout scheduled → Paid, with the reply in the thread and the bell's notifications. axe on the queue, the claim page and each dialog at 390, 768 and 1440px |

## Done when

- A handler can pick up, approve or decline, reopen, reply, note, record a settlement and mark it paid from `/staff/claims`, each audited and following the rulebook; an admin can reassign.
- The customer sees each change in their tracker, bell and email.
- Staff sign-in lands on `/staff/claims`.
- Preview checked by Damion, including a phone.

## Notes from the build

- **Where the code is:**
  - Rulebook: `src/features/claims/status.ts` (`MOVES`, `canMove`, `movesFrom`, `DECLINE_REASON_LABELS`); money helpers `src/features/claims/money.ts` (`parsePounds`, `workingDaysFrom`).
  - Data: `src/server/data/claims-staff.ts` (reads `staffListClaims`, `staffClaimCounts`, `staffGetClaim`, `staffAssignableHandlers`; writes `staffAssignClaim`, `staffReassignClaim`, `staffMoveClaim`, `staffSaveSettlement`, `staffMarkPaid`, `staffReplyToClaim`, `staffAddClaimNote`) and `claim-staff-rows.ts` (`lockClaim`, `bump`, `statusChanged`, `countsFor`). The old staff reads left `claims.ts`.
  - UI: `src/features/staff/claims/` (`ClaimQueue`, `StaffClaimPage`, `ClaimDialogs`, `SettlementDialog`, `NoClaimAccess`, `use-claim-write.ts`, `actions.ts`, `search.ts`, `dates.ts`, `types.ts`). Routes: `src/routes/_staff/staff/claims.index.tsx`, `claims.$reference.tsx`, `src/routes/_staff/staff/index.tsx` (/staff → the queue), `src/routes/signed-in.tsx` (the landing).
  - The console now lives in `src/routes/_staff.tsx`; `/admin` is a plain outlet.
  - Migration `0035_staff_claims` (`claim_events.reason`, `claims (status, submitted_at, id)`); email template `claim_updated`.
  - E2E: `e2e/staff-claims.spec.ts`, with `backdateClaim` in `e2e/db.ts`.
- **Changed from the approved spec:**
  - **Admins assign before acting too** (checkpoint review). Decision 10's "assign first" applies to everyone; an admin may act on a claim someone else holds. Reopening a deactivated handler's decline is the one exception.
  - **Reassign refuses** giving a claim to whoever holds it, an unheld claim to the queue, and the claim's own policyholder (decision 26).
  - **Opening a claim marks read only the customer messages it shows,** so one arriving mid-read stays new.
  - **"Confirm it's you"** comes back as a refusal through `defineWrite`'s `before` hook, as 6.8b's writes do, and the page retries with the same key.
  - **A dialog sends the version it opened on,** so a 30-second refresh underneath it can't turn a stale edit into an overwrite (final review).
  - **One `claim.viewed` per person per claim per 15 minutes** (Damion's preview check, 7 Dec 2026): the page's 30-second refresh re-reads the claim, and each re-read wrote a view, about 30 in a few minutes. `file.viewed` is unchanged.
  - **Taking a claim over** reads "DDW (H-011) took this over from E2E staff (H-003)", not "Assigned to DDW by DDW" (same check).
  - **From the same check:** "Anyone" in the Handler filter is a real choice (it was a disabled placeholder, so a handler filter couldn't be cleared there); the queue's status pill keeps its width; a claim sent in another year shows the year.
  - `StaffConsoleData.nav.claims` carries `canAssign`, so the queue knows whether to load the Handler filter.
- **Calls made in the build:**
  - Incident types use the customer side's labels ("Car · Collision or vehicle damage"), not the frames' shorter ones; a staff reply shows "{name} ({code}) · Reply".
  - The staff page has its own open "What happened" and "Third party" cards; 6.6's `ClaimDetailsCard` is the customer's, collapsed.
  - Photo thumbnails come with the claim (audited as `claim.viewed`); a full-size file opens in a new tab through `staffGetFileUrl` (`file.viewed`). Files store no names, so documents read "Document 1 (PDF)".
  - The queue's Show more pages drop on the 30-second refresh.
  - Dev's 11 seeded `business` claims show as "Business · …" (the E2E found the queue crashing on them).
- **Deferred (minor):** the queue sorts by `date_trunc(submitted_at)`, which the new index can't serve (speed only, deep pages); a corrected settlement keeps the original `approved_by`; `/signed-in`'s redirect may not carry `no-store`; the console makes two server calls per staff navigation; a dialog closes before the re-read lands; editing a settlement whose date has passed needs a new date with no hint why; no client cap on the approved amount (the server refuses over £1,000,000); the Handler filter shows blank for a code not in the list.

