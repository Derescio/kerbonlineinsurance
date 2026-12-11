# 6.6 The claim page, tracker, messages and the bell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer opens a claim they've sent at `/account/claims/$reference` and sees its progress, activity, settlement, messages, files and details. They can reply and add files while it's open. The bell, the Overview's Open claims card and linked Claims centre rows show what's new.

**Architecture:**
- **Pure models first.** `src/features/claims/claim-page-model.ts` turns a status plus events, messages and files into tracker stages, activity lines and headings. It's unit-tested, and the page components only render it.
- **Data layer:**
  - one read for the page, `getMyClaimPage`, in `claims.ts`;
  - the customer's message writes in a new `claim-messages.ts`;
  - the bell's reads and writes in a new `notifications.ts`;
  - a `notify()` helper in `src/server/notifications/notify.ts` (outside `src/server/data`, which exports only reads and writes).
- **Server functions** in `src/features/claims/server.ts` (claim page) and a new `src/features/notifications/server.ts` (bell).
- **The page** reuses 6.5's upload hook and components. It refreshes with `router.invalidate()` every 30 seconds while visible, and on focus.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [06-claims-tracker.md](06-claims-tracker.md). Frames: the spec's **Sources** (claim page `304:4975`–`304:5035`, details `306:6586`, messages `304:5555`–`304:5903`, files `304:5931`–`304:6375`, bell `304:5039`–`304:5530`, Overview `304:9186`–`304:9368`, rows `304:9402`–`304:9454`). Brief: [06-figma-brief.md](06-figma-brief.md).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.6-claims-tracker`, from `staging` (already made). The first commit carries the spec, the brief and this plan.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- Don't run browser tests or `vp build` while `vp dev` is running. One is up on port 3000 now; stop it before Task 6's browser tests.
- After `tsr generate`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.
- **There is a migration** (Task 5, data only). Previews never migrate, and `dev` is also staging, so `vp run db:migrate` against `dev` before the E2E and the preview check. Say so in the PR.
- Before the E2E, check port 3000 for an old `vp dev`. Run your own server, and point Playwright at its port.

**Figma:** where a frame and this plan disagree on copy or layout, the frame wins. Record the difference in the spec's "Notes from the build". There are two known exceptions, both from the spec:
- PDFs are named `Document_{n}_{reference}`, not "repair-estimate.pdf".
- The decline reason comes from the event's note.

**Values:**
- Open statuses are `OPEN_CLAIM_STATUSES` (`received`, `assessing`, `approved`). Messages are allowed on those plus `declined`. Uploads keep `createUpload`'s own rule. Never restate either list: import it.
- File limits come from `KIND_LIMITS`.
- Message body: trimmed, 1–2,000 characters. The counter shows from 1,900.
- `sendMyClaimMessage`: `idempotent: { action: "claim.message" }`, and `limit: { action: "claim.message", rule: { max: 30, windowSeconds: 3600 } }`.
- `file_added` event: `visibility = 'customer'`, `note = 'photo' | 'document'`, the customer as actor. Written only when the claim isn't `draft`.
- `claim.received` notification: title "We've received your claim", body "Claim {reference} was submitted.", `linkPath` `/account/claims/{reference}`.
- Refresh interval is 30,000 ms. The bell list shows the newest 10. The badge shows "9+" above 9.
- Times and days are London time, through the existing helpers (`longDay`, `todayIso`, 6.5's `HH:mm` formatting).

**Copy, verbatim** (the frames may override):
- **Titles** by status:
  - received: "We've received your claim"
  - assessing: "Your claim is being assessed"
  - approved: "Your claim is approved"
  - declined: "We can't pay this claim"
  - settled: "Your claim is complete"
- **Badges:**
  - received: "Received" (info)
  - assessing: "Being assessed" (info)
  - approved: "Approved" (success)
  - declined: "Declined" (neutral)
  - settled: "Paid" (success)
- **Tracker:**
  - Title "Claim progress".
  - Stages "Claim received", "Being assessed", "Decision", "Paid".
  - "Current stage"; "We'll tell you our decision."; "Your agreed payout is sent."; "Approved" and "Declined" under Decision.
- **Line under the tracker:**
  - received: "An assessor normally picks it up within 1–2 working days."
  - assessing: "{Name} is reviewing it. We'll message you if we need anything." Without a handler: "We're reviewing it. We'll message you if we need anything."
  - approved: "Your payout of {£} is scheduled for {d MMM yyyy}." With no settlement: "We'll confirm your payout shortly."
  - declined: {note}, or else "We've sent you a message explaining why." Then "If you disagree, reply below and we'll look again."
  - settled: "We paid {£} on {d MMM yyyy}."
- **Activity:**
  - "Activity"; "Show all activity".
  - "Claim submitted"; "Claim is being assessed"; "Claim approved"; "Claim declined"; "Claim complete".
  - "You added {n} photo(s)" / "{n} document(s)" / "{n} photos and {m} documents".
  - "Payout scheduled for {d MMM}"; "Payout paid"; "{Name} sent you a message".
- **Settlement:**
  - "Settlement"; "Approved amount"; "Your excess" (−); "Your payout".
  - "Paid to {payee} ····{last4}".
  - "Expected by {d MMM yyyy}" or "Paid on {d MMM yyyy}".
  - "Your excess is taken off the approved amount."
- **Messages:**
  - "Messages"; "Your conversation with {Name}" or "Your conversation with our claims team".
  - "{Name} · Claims handler" or "Claims handler"; "You"; "New".
  - Empty: "Your handler will message you here. You can also send a message now."
  - "Your message"; placeholder "Write a message to your handler…"; "Send"; "Up to 2,000 characters".
  - "Sending…"; "Not sent. Try again".
  - Rate limit: "You've sent a lot of messages. Try again in a few minutes."
  - Closed: "This claim is closed to new messages."
  - Settled: "This claim is closed. For anything new, start a claim." and "Start a claim".
- **Files:**
  - "Photos and documents"; "Photos" "{n} of 10"; "Documents" "{n} of 5".
  - "Add photos"; "Add documents"; "Added {d MMM}".
  - "Files can't be removed after you submit your claim."
  - Limit: "This claim has 10 photos, the most we can take."
- **Details:**
  - "Your claim details"; "Show details" / "Hide details".
  - "To change these, send a message to your handler."
  - "Police notified: No" or "Police reference: {ref}"; "Your excess: {£}".
- **Bell:**
  - Accessible name "Updates, {n} unread" or "Updates".
  - "Updates"; "Mark all as read".
  - Empty: "No updates yet. We'll let you know here when something changes."
  - Ages "{n}m ago" / "{n}h ago" under a day, else "d MMM".
- **Overview card:** "Open claims"; "{n} new message(s)"; "View claims"; "Nothing open".
- **Claims centre rows:** "Updated {d MMM}"; "New message".
- **Submitted page:** a new button, "Track your claim".

## Review Focus

1. **A staff message arrives while the claim page is open.** It appears within 30 seconds with "New", is marked read only once it has rendered, and the bell's count drops. A message that lands between the read and the mark stays unread. Task 3 (the `upTo` cutoff) and Task 7 (the re-mark after a reload) test this.
2. **Send fails on a bad connection, and the customer retries.** One row is stored, whatever the number of retries, because the retry reuses the message's key. A rate-limit refusal shows its own sentence and no retry. Task 3 and Task 7 test this.
3. **A customer guesses another reference, or a staff user id.** They get the account 404. The page payload never holds `internal` events, staff user ids or another customer's notifications. Task 3 and Task 4 test this.
4. **A message body with HTML, or many line breaks.** It renders as text with the breaks kept, and never runs as HTML. Task 7 tests this.
5. **A claim moved straight from received to approved, or settled with no `settlement_paid` event (older data).** The tracker shows every earlier stage done, with no time where there's no event, and never shows a later stage as current. Task 1 tests this.

---

### Task 1: Status labels and the claim page model

**Files:**
- Create: `src/features/claims/status-labels.ts`, `src/features/claims/claim-page-model.ts`, `src/features/claims/claim-page-model.test.ts`
- Modify: `src/features/claims/ClaimsCentre.tsx` (drop its `STATUS` map, import `CLAIM_STATUS_LABELS`), `src/features/claims/claims-centre.browser.test.tsx` (labels "Being assessed" and "Paid")

**Interfaces:**
- Produces:
  - `CLAIM_STATUS_LABELS: Record<SubmittedStatus, { label: string; tone: BadgeProps["tone"] }>`, where `type SubmittedStatus = "received" | "assessing" | "approved" | "declined" | "settled"`.
  - `claimTitle(status: SubmittedStatus): string`.
  - `trackerStages(input: TrackerInput): TrackerStage[]`, where:
    - `TrackerInput = { status: SubmittedStatus; events: ClaimEventView[] }`;
    - `TrackerStage = { key: "received" | "assessing" | "decision" | "paid"; label: string; state: "done" | "current" | "todo"; at: Date | null; detail: string | null }`.
  - `trackerLine(input: { status; handlerName: string | null; settlement: SettlementView | null; declineNote: string | null }): string[]` (one or two paragraphs).
  - `activityLines(input: { events: ClaimEventView[]; messages: MessageView[] }): ActivityLine[]`, newest first, where `ActivityLine = { key: string; text: string; at: Date; showTime: boolean }`.
  - `notificationIcon(type: string): "message" | "card" | "document"`.
  - `ageLabel(at: Date, now: Date): string`.
  - `SettlementView` and `MessageView` are the types Task 3 returns. Declare them in `src/server/data/claims.ts` in this task, so both tasks share them:
    - `SettlementView = { approvedPence: number; excessPence: number; payoutPence: number; payeeName: string; accountLast4: string; status: "scheduled" | "paid"; expectedOn: string; paidAt: Date | null }`
    - `MessageView = { id: string; from: "customer" | "staff"; senderName: string | null; body: string; createdAt: Date; isNew: boolean }`

- [ ] **Step 1: Write the failing tests** in `claim-page-model.test.ts`:
  - "each status has a label and a title", iterating `claimStatuses` minus `draft`. It fails if a status has none.
  - "received: stage 1 done at the submitted event, Being assessed current, later stages todo".
  - "assessing → approved → settled: every stage done with its event's time; Paid from settlement_paid".
  - "settled with no settlement_paid: Paid done at the status_changed → settled time".
  - "received straight to approved: Being assessed done with at null, Decision done with detail 'Approved', Paid current".
  - "declined: three stages, Decision done with detail 'Declined', no Paid stage".
  - "trackerLine for each status, with and without handler, with and without settlement, declined with and without a note".
  - "activityLines: newest first; staff messages become '{Name} sent you a message'; customer messages are left out; same-London-day file_added events merge into 'You added 2 photos and 1 document'; two days give two lines; file lines have showTime false".
  - "notificationIcon: claim.message → message, claim.paid → card, claim.updated → document, payment.failed → card, policy.renewal_due → document".
  - "ageLabel: 5 minutes → '5m ago', 2 hours → '2h ago', 2 days → '26 Sep'".
- [ ] **Step 2:** Run `vp test src/features/claims/claim-page-model.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement both modules. Stage times come from the first event that reached the stage (the spec's decision 4). The "current" stage is the first stage not done; for `settled`, none is current.
- [ ] **Step 4:** Point `ClaimsCentre.tsx` at `CLAIM_STATUS_LABELS`, and update its browser test's expected labels.
- [ ] **Step 5:** Run `vp test src/features/claims/claim-page-model.test.ts` and `vp check`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(claims): status labels and the claim page's tracker and activity model` (with the spec, brief and plan in this first commit).

---

### Task 2: `notify()`, the `claim.received` notification and `file_added` events

**Files:**
- Create: `src/server/notifications/notify.ts`
- Modify: `src/server/data/claim-drafts.ts` (`submitMyClaim`), `src/server/data/files.ts` (`confirmUpload`), `src/server/data/claim-drafts.int.test.ts`, `src/server/data/files.int.test.ts`

**Interfaces:**
- Produces: `notify(tx: Tx, n: { userId: string; type: string; title: string; body: string; linkPath: string }): Promise<void>`. 6.10 reuses it.
- Produces: `claimPagePath(reference: string): string` → `/account/claims/{reference}`, exported from `notify.ts`.

- [ ] **Step 1: Write the failing tests:**
  - `claim-drafts.int.test.ts`:
    - "submit writes one claim.received notification with the copy and link";
    - "a replayed submit writes no second notification";
    - "a rolled-back submit leaves no notification".
  - `files.int.test.ts`:
    - "confirming a photo on a received claim writes one file_added event, note photo, customer visibility";
    - "a document gives note document";
    - "confirming on a draft writes no event";
    - "a rejected file writes no event";
    - "a repeat confirm writes no second event".
- [ ] **Step 2:** Run `vp test src/server/data/claim-drafts.int.test.ts src/server/data/files.int.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `notify`. Call it inside `submitMyClaim`'s transaction, after the event insert. In `confirmUpload`'s ready branch, read the claim's status (`files.claimId`) and insert the event when it isn't `draft`.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): notify on submit, and record files added after submit on the claim's timeline`.

---

### Task 3: The claim page's data: read, send, mark seen

**Files:**
- Create: `src/server/data/claim-messages.ts`, `src/server/data/claim-messages.int.test.ts`
- Modify: `src/server/data/claims.ts` (`getMyClaimPage`, extended `getMyClaimsCentre`, `getMyOpenClaimsSummary`), `src/server/data/claims.int.test.ts`, `src/server/data/index.ts`, `src/server/data/permissions.int.test.ts`

**Interfaces:**
- Consumes: `claimPagePath` (Task 2), `SettlementView` and `MessageView` (Task 1), `claimPolicyLine`, `excessParts`, the `listMyClaimFiles` row shape.
- Produces:
  - `getMyClaimPage = defineRead("signed_in", z.object({ reference: z.string() }), …)` returns `{ status: "draft" } | { status: "submitted"; claim: ClaimPageView }`. `ClaimPageView` has:
    - `id`, `reference`, `status: SubmittedStatus`, `product`, `policyLine`, `excessPence`;
    - `lastUpdatedAt: Date`, `submittedAt: Date`, `handlerName: string | null`;
    - `details` (the same fields as 6.5's `DraftView` minus `version` and `savedAt`);
    - `events: ClaimEventView[]` (customer only, oldest first), `settlement: SettlementView | null`;
    - `messages: MessageView[]` (oldest first), `files: MyClaimFile[]`, with pending rows dropped.

    It never returns `actorUserId` or `senderUserId`.
  - `sendMyClaimMessage = defineWrite(z.object({ reference: z.string(), body: z.string() }), { idempotent: { action: "claim.message" }, limit: { action: "claim.message", rule: MESSAGE_RULE } }, …)` returns `MessageView`, or a `Rejected` with `MESSAGE_CLOSED`, `MESSAGE_EMPTY` or `MESSAGE_TOO_LONG`. Export `MESSAGE_RULE = { max: 30, windowSeconds: 3600 }`.
  - `markMyClaimSeen = defineWrite(z.object({ reference: z.string(), upTo: z.coerce.date() }), {}, …)` returns `{ messages: number; notifications: number }`.
  - `getMyClaimsCentre`'s `ClaimRow` gains `policyLine: string`, `updatedAt: Date` and `hasNewMessage: boolean`.
  - `getMyOpenClaimsSummary = defineRead("signed_in", z.object({}), …)` returns `{ count: number; newest: { reference: string; status: SubmittedStatus } | null; newMessages: number }`.

- [ ] **Step 1: Write the failing tests:**
  - **`claims.int.test.ts`:**
    - "getMyClaimPage returns the customer's own claim with customer events only, the settlement, messages with display names and isNew, and files without pending rows";
    - "it never holds a staff user id" (`JSON.stringify` doesn't contain the handler's user id);
    - "another customer's reference is NOT_FOUND";
    - "a draft returns { status: 'draft' }";
    - "lastUpdatedAt is the newest of claim, visible event, message and ready file, and ignores an internal event";
    - "a deleted staff sender gives senderName null".
  - **`claims.int.test.ts`:**
    - "Claims centre rows carry policyLine, updatedAt and hasNewMessage";
    - "getMyOpenClaimsSummary counts received/assessing/approved, names the newest, counts unread staff messages on open claims only".
  - **`claim-messages.int.test.ts`:**
    - "stores a trimmed customer message";
    - "same key twice → one row";
    - "refuses draft and settled with MESSAGE_CLOSED; allows declined";
    - "refuses blank and 2,001 characters";
    - "another customer's reference is NOT_FOUND";
    - "the 31st message in an hour is refused by the limit";
    - "markMyClaimSeen marks this claim's staff messages up to upTo, leaves a later one and the customer's own, marks only this user's notifications whose linkPath is the claim's page".
  - **`permissions.int.test.ts`:** customer B can't read, message or mark A's claim.
- [ ] **Step 2:** Run `vp test src/server/data`. Expected: FAIL.
- [ ] **Step 3:** Implement. Handler and sender names come from a join to `staff_members.display_name`. `hasNewMessage` and `newMessages` are `exists` and `count` over `claim_messages where sender_kind = 'staff' and read_at is null`.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): read a sent claim's page, send a message and mark it seen`.
- [ ] **Step 6: Checkpoint review.** Dispatch one reviewer (model `sonnet`) over Tasks 2–3's diff against spec decisions 2, 6, 9, 10 and 15, and Review Focus 1–3. Fix what it confirms, then commit.

---

### Task 4: Notifications data and the session hint's count

**Files:**
- Create: `src/server/data/notifications.ts`, `src/server/data/notifications.int.test.ts`
- Modify: `src/server/auth/session-hint.ts` (and its test), `src/server/data/index.ts`, `src/server/data/permissions.int.test.ts`

**Interfaces:**
- Produces:
  - `listMyNotifications = defineRead("signed_in", z.object({}), …)` returns `NotificationView[]`, the newest 10, where `NotificationView = { id: string; type: string; title: string; body: string; linkPath: string | null; createdAt: Date; unread: boolean }`.
  - `countMyUnread = defineRead("signed_in", z.object({}), …)` returns `number`.
  - `markMyNotificationsRead = defineWrite(z.object({ ids: z.array(z.uuid()).max(50).optional() }), {}, …)` returns `{ marked: number }`. With no `ids`, it marks all of this user's notifications.
  - `sessionHintResponse` returns `{ signedIn: boolean; unread: number }`. `unread` is `0` when signed out, or when the session still owes a 2FA code.

- [ ] **Step 1: Write the failing tests:**
  - "lists only the user's own, newest first, at most 10";
  - "counts unread";
  - "marks the given ids, ignoring another user's id";
  - "marks all";
  - "the session hint returns the unread count signed in, 0 signed out and 0 owing 2FA, still private, no-store".
  - The permissions suite covers all three functions.
- [ ] **Step 2:** Run `vp test src/server/data/notifications.int.test.ts src/server/auth`. Expected: FAIL.
- [ ] **Step 3:** Implement. The session hint builds the actor only for a fully signed-in session, using the same route as `getActor`. Use the `(user_id, read_at)` index.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(account): notifications for the bell, and the unread count on the session hint`.

---

### Task 5: Seed updates and the link migration

**Files:**
- Create: `drizzle/0032_notification_claim_links.sql` (from `vp run db:generate --custom --name notification_claim_links`), and its journal entry
- Modify: `scripts/seed/builders.ts`, `scripts/seed/generate.test.ts`, `src/server/db/migrations.int.test.ts` (or the nearest existing migration test; add one if none exists)

- [ ] **Step 1: Write the failing tests:**
  - `generate.test.ts`:
    - "every notification links to /account/claims/{reference} of a real claim";
    - "each sent claim has one claim.received; each assessed claim one claim.message; each settled claim one claim.paid";
    - "every declined claim's status_changed → declined event has a note".
  - Migration test:
    - "rewrites /claims/{uuid} to /account/claims/{reference}";
    - "a missing claim's link becomes /account/claims";
    - "other links are untouched";
    - "running it twice changes nothing".
- [ ] **Step 2:** Run `vp test scripts/seed src/server/db`. Expected: FAIL.
- [ ] **Step 3:** In the seed, notify with the Task 2 and spec decision 15 copy, through `claimPagePath`. Pick decline notes from a fixed list of three or more, including "The damage happened before your cover started." and "The policy doesn't cover wear and tear.".
- [ ] **Step 4:** Write the SQL: two `update`s on `link_path ~ '^/claims/[0-9a-f-]{36}$'`. The first joins `claims` on `substring(link_path from 9)::uuid`. The second sets `/account/claims` on the rows still matching.
- [ ] **Step 5:** Same run, then `vp run db:check` and `vp check`. Expected: PASS.
- [ ] **Step 6:** Commit `fix(seed): notifications link to the claim page, with the types and decline reasons the tracker shows`.

---

### Task 6: The claim page route, its read-only sections and the redirects

**Files:**
- Create: `src/routes/account_.claims_.$reference.index.tsx`, `src/features/claims/ClaimPage.tsx`, `src/features/claims/ClaimTracker.tsx`, `src/features/claims/ClaimActivity.tsx`, `src/features/claims/SettlementCard.tsx`, `src/features/claims/ClaimDetailsCard.tsx`, `src/features/claims/claim-page.css`, `src/features/claims/claim-page.fixtures.ts`, `src/features/claims/claim-page.browser.test.tsx`
- Modify: `src/features/claims/server.ts` (`getMyClaimPageFn`, `markMyClaimSeenFn`, `sendMyClaimMessageFn`), the four step routes (`incident`, `what-happened`, `documents`, `review`: a submitted claim redirects to `/account/claims/$reference`), `account_.claims_.$reference.submitted.tsx` and `SubmittedPage.tsx` ("Track your claim"), `routeTree.gen.ts`

**Interfaces:**
- Consumes: Task 1's model, and Task 3's `ClaimPageView` and functions.
- Produces: `<ClaimPage claim={ClaimPageView} now={Date} />`. It holds the messages and files sections as slots, which Task 7 fills: `messages?: ReactNode; files?: ReactNode`.
- Produces: `useLiveRefresh(ms = 30_000)` in `src/features/claims/use-live-refresh.ts`. It calls `router.invalidate()` on an interval while `document.visibilityState === "visible"`, and on `visibilitychange` / `focus`.

- [ ] **Step 1: Write the failing browser tests**, from fixtures for each status:
  - "the tracker renders events in order with the right labels" (the phase gate);
  - "each status's title, badge and line under the tracker";
  - "the settlement card only with a settlement, showing Expected by or Paid on";
  - "activity shows 5 lines, then all after Show all activity";
  - "details are collapsed, and Show details reveals the declared fields with the other party";
  - "home shows the address line and no registration".
  - Also, in `submitted-page.browser.test.tsx`: "Track your claim links to the claim page".
- [ ] **Step 2:** Stop `vp dev`, then run `vp test src/features/claims`. Expected: FAIL.
- [ ] **Step 3:** Build the components to frames `304:4975`–`304:5035` and `306:6586`. The layout has two columns on web (main 1fr, aside 360px) and one column under 1024px, with the tracker first on mobile. Rendering the page calls `markMyClaimSeen` once after mount, with the newest staff message's `createdAt`.
- [ ] **Step 4:** Build the route as `account_.claims_.$reference.index.tsx`, following the `review.tsx` pattern: `private, no-store`, `requireSignedIn`, and NOT_FOUND → the account 404. A draft redirects to `draftHref`. Run `vp run generate-routes`, then re-append the `Register` block. Point the four step routes' "submitted" redirect at the new route.
- [ ] **Step 5:** Same test run, then `vp check`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(claims): a sent claim's page with its progress, activity, settlement and details`.

---

### Task 7: Messages and adding files on the claim page

**Files:**
- Create: `src/features/claims/ClaimMessages.tsx`, `src/features/claims/use-claim-messages.ts`, `src/features/claims/ClaimFiles.tsx`
- Modify: `src/features/claims/ClaimPage.tsx`, the route from Task 6 (`useLiveRefresh`), `src/features/claims/PhotoGrid.tsx` and `DocumentList.tsx` (an optional `removable={false}` and `addedAfter?: Date` for "Added {d MMM}"), `claim-page.browser.test.tsx`

**Interfaces:**
- Consumes: `sendMyClaimMessageFn` and `markMyClaimSeenFn` (Task 6's server functions), 6.5's `useClaimUploads`, `UploadZone`, `PhotoGrid` and `DocumentList`.
- Produces: `useClaimMessages(initial: MessageView[], send: (body: string, key: string) => Promise<WriteResult<MessageView>>)`. It returns `{ messages: (MessageView | Pending)[]; send(body): void; retry(id): void }`. `Pending` holds `{ id; body; key; state: "sending" | "failed" | "limited" }`. The key is made once per message with `crypto.randomUUID()` and reused on retry.

- [ ] **Step 1: Write the failing browser tests:**
  - "messages are grouped by day, with staff on the left with the name, You on the right, and New on unread staff";
  - "the empty state";
  - "a body with `<script>alert(1)</script>` and two line breaks renders as text with the breaks";
  - "the counter appears at 1,900, turns to an error over 2,000, and Send is disabled";
  - "blank can't be sent";
  - "Send shows the message dimmed with Sending…, then settled";
  - "a failure shows Not sent. Try again; the retry sends the same key";
  - "a rate-limit refusal shows its sentence with no retry";
  - "settled shows the closed line and Start a claim, with no composer";
  - "declined keeps the composer";
  - "New pills survive a reload in the same visit; a reload bringing a new staff message calls markMyClaimSeen again";
  - "files show counters and no remove; Add photos and Add documents only for received, assessing and approved; a file confirmed after submit shows Added 25 Sep".
- [ ] **Step 2:** Run `vp test src/features/claims`. Expected: FAIL.
- [ ] **Step 3:** Implement to frames `304:5555`–`304:5903` and `304:5931`–`304:6375`. After a batch of uploads, re-read with `router.invalidate()`, as 6.5's step 3 does.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): reply to the handler and add photos and documents from the claim page`.
- [ ] **Step 6: Checkpoint review.** Dispatch one reviewer (model `sonnet`) over Tasks 6–7 against spec decisions 1, 3–5, 7, 8, 10–13 and Review Focus 1, 2 and 4. Fix what it confirms, then commit.

---

### Task 8: The bell in both headers

**Files:**
- Create: `src/features/notifications/server.ts` (`listMyNotificationsFn`, `countMyUnreadFn`, `markMyNotificationsReadFn`), `src/components/site/NotificationBell.tsx`, `src/components/site/notification-bell.css`, `src/components/site/notification-bell.browser.test.tsx`
- Modify: `src/features/account/AccountShell.tsx` (the bell before the avatar), `src/components/site/SiteHeader.tsx` (the bell only when signed in, with its slot reserved), `src/components/site/use-session-hint.ts` (returns `{ hint, unread }`), `src/components/site/links.ts` (remove `notificationsLink`), `site.browser.test.tsx`, `account-shell.browser.test.tsx`

**Interfaces:**
- Produces: `<NotificationBell initialUnread?: number; loadUnread: () => Promise<number> />`.
  - It loads the list on open through `listMyNotificationsFn`.
  - It refetches the count on focus, and every 30 seconds while the tab is visible.
  - It uses `Dialog presentation="sheet"` under 768px, and a popover panel otherwise.
- The account shell passes `loadUnread={() => countMyUnreadFn()}`. It fetches the count after mount, because threading it through every account route's loader isn't worth it. Record this in the spec's "Notes from the build": the spec says "from its loader". The public header passes the hint's `unread` as `initialUnread`, and `loadUnread` re-asks `/api/session-hint`.

- [ ] **Step 1: Write the failing browser tests:**
  - "the badge shows the count, 9+ over 9, and none at 0, with the accessible name 'Updates, 3 unread'";
  - "opening lists items with icons, unread dots and ages";
  - "clicking an item marks it read and navigates to its link";
  - "Mark all as read clears the dots and the badge";
  - "the empty state";
  - "at 390px it opens as a sheet with a close button";
  - "Escape closes it and returns focus to the bell";
  - "the public header shows no bell signed out, and shows the bell with the hint's count signed in";
  - "the account shell shows the bell".

  Update the old "Notifications" link assertions.
- [ ] **Step 2:** Run `vp test src/components/site src/features/account/account-shell.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement to frames `304:5039`–`304:5530`.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(account): the bell shows and clears updates in the account and public headers`.

---

### Task 9: Open claims on the Overview, and linked Claims centre rows

**Files:**
- Modify: `src/features/account/Overview.tsx`, `overview.css`, `overview.fixtures.ts`, `overview.browser.test.tsx`, `src/features/account/policies.ts` (or wherever the Overview's server functions live: `getMyOpenClaimsSummaryFn`), `src/routes/account.tsx` (load it alongside the others), `src/features/claims/ClaimsCentre.tsx`, `claims.css`, `claims.fixtures.ts`, `claims-centre.browser.test.tsx`

- [ ] **Step 1: Write the failing browser tests:**
  - "Open claims shows the count, the newest's reference and badge, '1 new message' and View claims";
  - "with none: 0 and Nothing open";
  - "with no policies, no stat row";
  - "Claims centre rows link to /account/claims/{reference}, with the policy line, Updated date, badge, New message pill and a chevron, for in progress and past".
- [ ] **Step 2:** Run `vp test src/features/account/overview.browser.test.tsx src/features/claims/claims-centre.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement to frames `304:9186`–`304:9454`. The stat row becomes four cards on web, as frame 01 draws it.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(account): open claims on the Overview, and claim rows that open the claim`.

---

### Task 10: E2E, axe, done markers and the PR

**Files:** Modify `e2e/claims.spec.ts`. If a seeded customer with an assessing claim, an unread staff message and a settled claim can't be found reliably on `dev`, add a small fixture helper in `e2e/` that inserts them for a fresh customer, the way 6.5's spec buys a policy.

- [ ] **Step 1: Write the tests:**
  - "an assessing claim with a new message":
    - The Overview shows Open claims with "1 new message", and the bell shows unread.
    - Open the claim: the tracker is at Being assessed, and the message shows New.
    - Send a reply: it shows.
    - Back on the Claims centre, the pill has gone, and the bell's count dropped.
  - "from submit to the claim page": 6.5's journey → Submitted page → Track your claim → Received → add a photo → Activity shows "You added 1 photo", and the bell has "We've received your claim".
  - "a settled claim shows the settlement card and no composer".
  - "a submitted claim's /review redirects to the claim page".
  - axe on the claim page (assessing and settled), the bell open, and the Overview, at 390, 768 and 1440px.
- [ ] **Step 2:** Run `vp run db:migrate` against `dev`. Then start your own `vp dev` (check port 3000 first), with the `kerb-dev` R2 values in `.env.local`, and run `vp exec playwright test e2e/claims.spec.ts`. Expected: PASS.
- [ ] **Step 3:** Commit `test(claims): E2E for the claim page, messages, the bell and open claims, axe on each`.
- [ ] **Step 4:** Mark the spec "done (…; E2E passed on `dev`, {date}; Damion's manual check pending)", and add "Notes from the build", with the bell's count source and any Figma differences. Mark the phase row 6.6 `done`, and tick build-plan 6.6.
- [ ] **Step 5:** Run `vp check`, `vp test` and `vp build`. Expected: PASS.
- [ ] **Step 6: Final review.** Dispatch one reviewer (model `sonnet`) over the whole branch. Fix what it confirms.
- [ ] **Step 7:** Commit `docs(claims): 6.6 done markers and build notes`. Push, and open the PR into `staging` using `plan/git-workflow.md`'s template, with the spec's commit message as the title. State that:
  - there's a data-only migration (`0032`), already run on `dev`;
  - it isn't ready to merge until Damion's manual check, including a phone, is done on the preview.
