# 6.10 Staff claims console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claims handlers and admins work sent claims at `/staff/claims`: pick up or reassign, approve, decline with a reason, reopen, reply, note, record the settlement and mark it paid, with every change audited, following the rulebook, and shown to the customer in the 6.6 tracker, bell and email.

**Architecture:**
- **Rulebook:** `src/features/claims/status.ts` is pure and shared: the page uses it to show actions, the server to refuse moves.
- **Data:** `src/server/data/claims-staff.ts` holds every staff claim read (moved from `claims.ts`) and write. Each write is one `defineWrite` transaction: lock the claim, check the conflict, rulebook, assignee and `version`; change; events; notification; email job; audit.
- **UI:** `StaffConsole` moves up to the `_staff` layout, so `/staff/*` and `/admin/*` share it. The pages live in `src/features/staff/claims/` and take their server calls as props (the 6.8 pattern: components import no server module).

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [10-staff-claims.md](10-staff-claims.md). **Brief:** [10-figma-brief.md](10-figma-brief.md). **Frames:** the spec's Figma table (`367:16041` to `367:23827`).

## Global Constraints

- Every staff read and write refuses the staff member's own claims (`assertNoConflict`, and a `customer_id <> actor.customerId` filter in lists and counts; never `ne(col, null)`).
- Drafts never reach staff: list, counts, detail, files and writes treat `status = 'draft'` as not found (spec decision 3).
- `updated_at` moves on every UPDATE (the 0002 trigger); compare times at millisecond precision.
- Server modules are imported inside server-function handlers; `src/features/**` components import no server module.
- Only `src/server/data/` touches tables; helpers used inside another write's transaction go in `*-rows.ts`.
- Copy: UK English, sentence case, curly apostrophes in UI copy; times "4 Dec 2026, 14:02"; money "£1,490.00".
- `CLAIM_CHANGED` = "This claim changed while you were looking. Reload to see it."
- Status labels and tones come from `src/features/claims/status-labels.ts` (6.6), not the frames' greens.
- Pages are `private, no-store`.
- Stage files by name; every commit ends with the Opsed Solutions and Claude co-author trailers.
- Don't run browser tests or the build while `vp dev` is up; run the whole browser project together before pushing.

## Review Focus

1. **Two staff acting on one claim at once** (assign/assign, approve/reassign): exactly one wins and the other gets `CLAIM_CHANGED` with nothing written. Pinned in Task 4 (`two handlers assigning at once`) and Task 5 (`a stale version writes nothing`).
2. **A staff member who is also a customer** never sees their own claim in the queue, counts, badge, detail or files, and can't act on it, including replies. Pinned in Task 3 (`own claims are left out of list and counts`) and Task 7 (`reply on your own claim is refused`).
3. **Money typed as text:** "1,840.00", "£1840" and "1840.5" in the settlement dialog become 184000, 184000 and 184050 pence; an excess larger than the amount gives a £0.00 payout, never negative. Pinned in Task 10 (`settlement dialog parses money and never shows a negative payout`) and Task 6 (`payout never below zero`).
4. **A reopened claim on the customer's tracker:** after decline → reopen → approve, the tracker shows Approved with no decline line, and Activity reads "Claim reopened". Pinned in Task 8.
5. **Deep queues:** paging past 25 with many claims sent in the same millisecond never repeats or skips a row. Pinned in Task 3 (`keyset paging with equal times`).

---

### Task 1: Rulebook, decline reasons, permission and audit actions

**Files:**
- Create: `src/features/claims/status.ts`, `src/features/claims/status.test.ts`
- Modify: `src/server/db/schema/values.ts` (add `CLAIM_DECLINE_REASONS`), `src/server/auth/permissions.ts` (add `claims.assign`, admin only), `src/server/audit/actions.ts`

**Interfaces:**
- Produces:
  - `CLAIM_DECLINE_REASONS = ["not_covered","below_excess","outside_cover_dates","not_enough_evidence","misrepresentation","duplicate"] as const`, `type ClaimDeclineReason` in `values.ts`.
  - In `status.ts`: `DECLINE_REASON_LABELS: Record<ClaimDeclineReason, string>` ("Not covered by the policy", "Below the excess", "Outside the cover dates", "Not enough evidence", "Details given were wrong", "Duplicate claim"); `type StaffMove = "assess" | "approve" | "decline" | "reopen" | "settle"`; `MOVES: Record<StaffMove, { from: SubmittedStatus; to: SubmittedStatus }>` (assess received→assessing, approve assessing→approved, decline assessing→declined, reopen declined→assessing, settle approved→settled); `canMove(from: string, to: string): boolean`; `movesFrom(status: string, opts: { hasSettlement: boolean }): StaffMove[]` (settle only with a settlement); `OPEN_STATUSES` re-exported from `#/server/account/constants` is **not** allowed (server module): define `STAFF_OPEN_STATUSES = ["received","assessing","approved"] as const` here and add a check in `status.test.ts` that it equals `OPEN_CLAIM_STATUSES`.
  - Audit actions (entity `claim`): `claim.assigned` "A claim was assigned to a staff member", `claim.status_changed` "A staff member moved a claim to a new status", `claim.settlement_recorded` "A staff member recorded a claim's settlement", `claim.settlement_updated` "A staff member corrected a claim's settlement", `claim.paid` "A staff member marked a claim's payout as paid", `claim.replied` "A staff member replied to a customer on a claim", `claim.note_added` "A staff member added an internal note to a claim".

- [ ] **Step 1: Write the failing tests** in `status.test.ts`:
  - `every allowed move passes`: for each `MOVES` entry, `canMove(from, to)` is true.
  - `every other move is refused`: for every pair of `claimStatuses` (draft included) not in `MOVES`, `canMove` is false; nothing leaves `settled`; nothing enters or leaves `draft`.
  - `settle needs a settlement`: `movesFrom("approved", {hasSettlement: false})` is `[]`; with `true` it's `["settle"]`; `movesFrom("assessing", …)` is `["approve","decline"]`; `movesFrom("declined", …)` is `["reopen"]`.
  - `open statuses match the account's`: `STAFF_OPEN_STATUSES` equals `OPEN_CLAIM_STATUSES` (this test file may import the server constant).
  - `every decline reason has a label`.
- [ ] **Step 2:** `vp test src/features/claims/status.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement `status.ts`, the values list, `claims.assign` (admin's list only, written out), the seven audit actions.
- [ ] **Step 4:** `vp test src/features/claims/status.test.ts src/server/audit src/server/auth` → PASS (the actions and permissions tests that enumerate lists pass or are updated to the new entries).
- [ ] **Step 5: Commit** `feat: the claim status rulebook, decline reasons, claims.assign and the staff claim audit actions`.

### Task 2: Migration, data contract and seed

**Files:**
- Modify: `src/server/db/schema/claims.ts` (`claimEvents.reason`, its check; `claims` index on `(status, submitted_at, id)`), `src/server/db/data-contract.ts` (`claim_events.reason`, copied, not personal), `scripts/seed/builders.ts` (declined events get a reason from `CLAIM_DECLINE_REASONS`)
- Create: `drizzle/0035_staff_claims.sql` (via `vp run db:generate`, then rename)
- Test: `src/server/db/constraints.int.test.ts`, `src/server/db/data-contract.test.ts`, `scripts/seed/generate.test.ts`

**Interfaces:**
- Produces: `claim_events.reason text null` with check `claim_events_reason_check`: `reason is null or (type = 'status_changed' and to_status = 'declined' and reason in (…the six…))`.

- [ ] **Step 1: Write the failing tests** in `constraints.int.test.ts`: `a decline event may carry a listed reason`; `reason refused on any other event` (a `note`, and a `status_changed` to `approved`); `an unlisted reason is refused`.
- [ ] **Step 2:** `vp test src/server/db/constraints.int.test.ts` → FAIL.
- [ ] **Step 3:** Schema changes, `vp run db:generate`, check the SQL (an `ADD COLUMN` nullable and a `CREATE INDEX`; no data to dedupe, since nothing is unique). Data contract entry. Seed: the builder's declined `status_changed` event picks a reason with the seeded random.
- [ ] **Step 4:** `vp test src/server/db scripts/seed` → PASS.
- [ ] **Step 5: Commit** `feat: claim_events.reason for decline codes, and the staff queue index`.

### Task 3: Staff reads in `claims-staff.ts`

**Files:**
- Create: `src/server/data/claims-staff.ts`, `src/server/data/claims-staff.int.test.ts`, `src/features/staff/claims/types.ts`
- Modify: `src/server/data/claims.ts` (remove `staffListClaims`, `staffGetClaim`, their types), `src/server/data/files.ts` (`staffListClaimFiles`, `staffGetFileUrl` refuse drafts), `src/server/data/permissions.int.test.ts` (new reads), `src/server/data/claims.int.test.ts` (move the staff tests)

**Interfaces:**
- Produces, in `src/features/staff/claims/types.ts` (types and copy only):
  ```ts
  export const CLAIM_CHANGED = "This claim changed while you were looking. Reload to see it.";
  export type ClaimOwner = "unassigned" | "mine" | "all" | string; // string = a staff code H-###
  export type ClaimStatusFilter = "open" | "received" | "assessing" | "approved" | "declined" | "settled";
  export interface ClaimCursor { at: string; id: string }
  export interface StaffPerson { name: string; code: string }
  export interface StaffClaimRow {
    id: string; reference: string; product: ClaimProduct; incidentType: IncidentType;
    policyLine: string; customerName: string; status: SubmittedStatus;
    handler: StaffPerson | null; submittedAt: Date; newMessage: boolean; newFiles: boolean;
  }
  export interface StaffClaimPage { rows: StaffClaimRow[]; next: ClaimCursor | null }
  export interface StaffClaimCounts { unassigned: number; mine: number }
  export type TimelineItem =
    | { kind: "event"; id: string; type: string; visibility: "customer" | "internal";
        fromStatus: string | null; toStatus: string | null; note: string | null;
        reason: ClaimDeclineReason | null; by: StaffPerson | "customer" | "system"; at: Date }
    | { kind: "message"; id: string; from: "customer" | "staff"; by: StaffPerson | null; body: string; at: Date };
  export interface StaffClaimView {
    id: string; reference: string; version: number; status: SubmittedStatus;
    product: ClaimProduct; incidentType: IncidentType; submittedAt: Date;
    handler: (StaffPerson & { userId: string }) | null; isMine: boolean;
    customer: { name: string; firstName: string; email: string; mobile: string | null };
    policy: { reference: string; coverLabel: string; policyLine: string; startsOn: string; endsOn: string;
              compulsoryExcessPence: number; voluntaryExcessPence: number };
    incident: { at: Date; location: string; description: string; chips: ChipKey[];
                policeAttended: boolean; policeReference: string | null };
    thirdParties: ThirdPartyView[];
    files: StaffClaimFile[]; // id, kind, name, thumbUrl, addedOn (ISO day or null)
    settlement: (SettlementView & { recordedBy: StaffPerson; recordedAt: Date; paidBy: StaffPerson | null }) | null;
    timeline: TimelineItem[]; // newest first
    moves: StaffMove[]; // from movesFrom()
  }
  export interface AssignableHandler extends StaffPerson { userId: string; openClaims: number }
  ```
- Produces, in `claims-staff.ts`:
  - `staffListClaims` — `defineRead("claims.read_all", z.object({ owner, status, after: cursor.optional() }))` → `StaffClaimPage`. 25 a page. Open filters sort `submitted_at asc, id asc`; `declined`/`settled` `desc, desc`. Cursor `at` is `submitted_at` truncated to ms. `owner = H-###` needs `claims.assign`, else FORBIDDEN. Flags by correlated subqueries on the page's rows (spec decision 6).
  - `staffClaimCounts` — `defineRead("claims.read_all", z.object({}))` → `StaffClaimCounts` (open claims only).
  - `staffGetClaim` — `defineRead("claims.read_all", z.object({ reference: z.string().regex(/^KRB-C-\d{5}$/) }))` → `StaffClaimView`; one transaction: read, `assertNoConflict`, mark customer messages `read_at = now()` where null, audit `claim.viewed`.
  - `staffAssignableHandlers` — `defineRead("claims.assign", z.object({}))` → `AssignableHandler[]`: active staff holding `claims_handler` or `admin`, sorted by name, with their open-claim counts.
  - `export const CLAIM_PAGE_SIZE = 25`.

- [ ] **Step 1: Write the failing tests** in `claims-staff.int.test.ts` (factories: `makeStaff`, `makeClaim`, `makeCustomer`, `makePolicy`, `makeFile`):
  - `drafts are never listed, counted or readable`: a draft claim; list `all/open` excludes it; `staffGetClaim` throws `NOT_FOUND`; `staffListClaimFiles` and `staffGetFileUrl` on its file throw `NOT_FOUND`.
  - `owner filters`: unassigned, mine (assigned to the actor), all; `H-004` for an admin; a handler passing `H-004` gets `FORBIDDEN`.
  - `status filters and order`: open oldest first; declined newest first; `settled` only.
  - `keyset paging with equal times`: 60 claims with the same `submitted_at`; walking `next` returns all 60 once each, then `next: null`.
  - `own claims are left out of list and counts`: an admin who is also a customer with one claim; list, counts and `staffGetClaim` (FORBIDDEN or NOT_FOUND, as `assertNoConflict` throws) leave it out.
  - `flags`: an unread customer message → `newMessage`; a `file_added` event after the last staff event → `newFiles`; a staff note after it → no `newFiles`.
  - `opening a claim marks customer messages read and audits`: `read_at` set on customer messages only; one `claim.viewed` row; staff messages' `read_at` untouched.
  - `the view`: customer name, email, mobile; policy excess parts; timeline newest first mixing events and messages, internal notes included, decline `reason` present; `moves` for an assessing claim are `["approve","decline"]`.
  - `assignable handlers`: deactivated staff left out; open counts right; a handler is refused.
- [ ] **Step 2:** `vp test src/server/data/claims-staff.int.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Move the old reads, keep their callers compiling (grep `staffListClaims|staffGetClaim`). Add the new reads to the permission suite's table (customer refused all; handler refused `staffAssignableHandlers`).
- [ ] **Step 4:** `vp test src/server/data` → PASS.
- [ ] **Step 5: Commit** `feat: the staff claim queue and claim reads, with drafts left out and keyset paging`.

### Task 4: Assign and reassign

**Files:**
- Modify: `src/server/data/claims-staff.ts`, `src/server/data/claims-staff.int.test.ts`, `src/server/data/permissions.int.test.ts`
- Create: `src/server/data/claim-staff-rows.ts` (shared in-transaction helpers)

**Interfaces:**
- Produces, in `claim-staff-rows.ts`:
  - `lockClaim(tx: Tx, actor: Actor, claimId: string): Promise<LockedClaim>` — `select … for update`, NOT_FOUND for a missing or draft claim, `assertNoConflict`. `LockedClaim = { id, reference, status, version, assignedHandlerId, customerId, customerUserId, customerEmail, customerFirstName }`.
  - `bump(tx, claimId, set: Partial<typeof claims.$inferInsert>): Promise<void>` — updates and `version = version + 1`.
  - `customerEvent(tx, e: { claimId; type; fromStatus?; toStatus?; note?; reason?; actorUserId })` and `internalNote(tx, claimId, note, actorUserId)`.
  - `statusChanged(tx, claim: LockedClaim, to: SubmittedStatus, opts: { actor: Actor; note?: string; reason?: ClaimDeclineReason })` — the customer-visible event, `claim.updated` notification ("Your claim has an update" / "{reference} is now {being assessed | approved | declined | settled}."; settled uses the paid notification instead, see Task 6), the `claim_updated` email job (key `claim-updated:{claimId}:{version}`), and audit `claim.status_changed`.
  - `staffPersonOf(tx, userId): Promise<StaffPerson>`.
- Produces, in `claims-staff.ts`:
  - `staffAssignClaim` — `defineWrite(z.object({ claimId: z.uuid(), version: z.number().int() }), { idempotent: { action: "claim.assign" } })`; needs `claims.update`; claim must be unassigned and open, else `rejected(CLAIM_CHANGED)`; assigns to the actor; `received` → also `statusChanged(…, "assessing")`; internal note "Sam Patel (H-004) picked this up."; audit `claim.assigned {from: null, to: "H-004"}`. Returns `{ claimId, status, version }`.
  - `staffReassignClaim` — `defineWrite(z.object({ claimId, version, toUserId: z.string().nullable() }), { idempotent: { action: "claim.reassign" } })`; needs `claims.assign`; open claims only; `toUserId` must be active staff with `claims.update` (else VALIDATION on `toUserId`); null returns it to the queue; `received` with a target → also assessing; note "Assigned to {name} ({code}) by {name} ({code})" or "Returned to the queue by {name} ({code})"; audit `claim.assigned {from, to}` (codes or null).
- Produces: email template `claim_updated` in `src/server/email/templates.ts` + `registry.ts`, params `{ name, reference, status: "being assessed" | "approved" | "declined" | "reopened" | "paid", url }`; subject "Your claim {reference} has an update"; body names the new status and links to the claim; no reasons, amounts or message text.

- [ ] **Step 1: Write the failing tests:**
  - `assign to me picks up a received claim`: assigned, `assessing`, `version` +1, one customer-visible `status_changed`, one internal note, one `claim.updated` notification, one `email.send` job with template `claim_updated`, one `claim.assigned` and one `claim.status_changed` audit row.
  - `assigning a returned assessing claim keeps its status`: no status event, no email.
  - `a claim someone holds is refused for a handler`: `CLAIM_CHANGED`, nothing written.
  - `two handlers assigning at once`: `Promise.all` of two handlers' assigns with the same version → one ok, one `CLAIM_CHANGED`; one assignment row.
  - `admin reassigns`: to another handler (note + audit `{from: "H-004", to: "H-007"}`), and back to the queue (`to: null`); a deactivated target refused; a handler calling it refused (FORBIDDEN).
  - `replays answer once`: same idempotency key twice → one assignment.
  - In `src/server/email/registry.test.ts` (or the templates test): `claim_updated renders each status without amounts`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement the rows helpers, both writes and the template.
- [ ] **Step 4:** `vp test src/server/data/claims-staff.int.test.ts src/server/email` → PASS.
- [ ] **Step 5: Commit** `feat: assign a claim to yourself, and admins reassign it, with the note, bell, email and audit`.

### Task 5: Approve, decline, reopen

**Files:** Modify `claims-staff.ts`, `claim-staff-rows.ts`, the int test, the permission suite.

**Interfaces:**
- Produces: `staffMoveClaim` — `defineWrite(z.discriminatedUnion("move", [ {move:"approve"}, {move:"decline", reason: z.enum(CLAIM_DECLINE_REASONS), explanation: z.string().trim().min(10).max(1000)}, {move:"reopen", note: z.string().trim().min(10).max(1000)} ] each with claimId, version), { idempotent: { action: "claim.move" } })`; needs `claims.update`; the actor must be the assignee or hold `claims.assign` (else `rejected("Assign it to yourself first.")` when unassigned, FORBIDDEN-as-`CLAIM_CHANGED` when someone else holds it); `canMove` else `CLAIM_CHANGED`; version mismatch → `CLAIM_CHANGED`.
  - **approve:** `statusChanged(…, "approved")`.
  - **decline:** `statusChanged(…, "declined", { note: explanation, reason })`, plus a `claim_messages` row (staff, the actor, body = explanation) with **no** `claim.message` notification.
  - **reopen:** `statusChanged(…, "assessing")` with email status "reopened", plus an internal note with the reopen note; if the holder is deactivated, `assigned_handler_id = null` and only `claims.assign` may do it.
  - Returns `{ claimId, status, version }`.

- [ ] **Step 1: Write the failing tests:** `approve writes the move, event, bell, email and audit in one transaction`; `decline needs a reason and an explanation` (VALIDATION fields `reason`, `explanation`); `decline writes the note, the reason code and a staff message with one bell`; `reopen writes the internal note and moves to assessing`; `reopen of a deactivated handler's claim is admin only and unassigns it`; `a refused move writes nothing` (approve on `received`, approve on `settled`); `a stale version writes nothing`; `acting on an unassigned claim asks to assign first`; `an admin may act on a claim someone else holds`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** `vp test src/server/data` → PASS.
- [ ] **Step 5: Commit** `feat: approve, decline with a reason, and reopen a claim, each audited and shown to the customer`.

### Task 6: Settlement and mark as paid

**Files:** Modify `claims-staff.ts`, the int test, the permission suite.

**Interfaces:**
- Produces:
  - `staffSaveSettlement` — `defineWrite(z.object({ claimId, version, approvedPence: z.number().int().min(1).max(100_000_000), excessPence: z.number().int().min(0), payeeName: z.string().trim().min(1).max(80), accountLast4: z.string().regex(/^\d{4}$/), expectedOn: isoDay }), { idempotent: { action: "claim.settlement" } })`; `requireFresh(actor)` first (as 6.8b, surfacing `SESSION_NOT_FRESH`); claim `approved`, assignee or `claims.assign`; `expectedOn` from today to today + 30 (London day) else VALIDATION on `expectedOn`. No row → insert (`approved_by` actor, payout = `Math.max(approved − excess, 0)`), set `claimed_amount_pence` when null, audit `claim.settlement_recorded`. A `scheduled` row → update, audit `claim.settlement_updated {before, after}`. A `paid` row → `CLAIM_CHANGED`. Both: customer-visible `settlement_scheduled` event, `claim.updated` bell "Your payout for {reference} is scheduled for {10 Oct}.", bump version.
  - `staffMarkPaid` — `defineWrite(z.object({ claimId, version }), { idempotent: { action: "claim.paid" } })`; `requireFresh`; claim `approved` with a `scheduled` settlement; settlement `paid`, `paid_at = now()`; customer-visible `settlement_paid` event; claim → `settled` with its `status_changed` event, the `claim_updated` email (status "paid") and audit `claim.status_changed`, but the bell is `claim.paid` "Your payout was paid" / "{£1,590.00} was paid for {reference}." (not `claim.updated`); audit `claim.paid {payout}`.
  - In `src/features/claims/money.ts` (create, shared with the dialog): `workingDaysFrom(isoDay: string, n: number): string` (skips Saturdays and Sundays) and `parsePounds(text: string): number | null` ("1,840.00", "£1840", "1840.5" → pence; blank, negative, more than 2 decimals or non-numeric → null).

- [ ] **Step 1: Write the failing tests:** `recording works out the payout and fills claimed amount once`; `payout never below zero` (approved 10000, excess 25000 → payout 0); `correcting writes a second event and settlement_updated`; `mark as paid settles the claim with one paid bell and the email`; `mark as paid without a settlement is refused`; `a paid settlement can't be edited`; `a not-fresh session is refused` (`SESSION_NOT_FRESH`, nothing written); `expected date beyond 30 days refused`. In `money.test.ts`: `parsePounds` cases above and `workingDaysFrom("2026-12-04", 3) === "2026-12-09"`.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `vp test src/server/data src/features/claims/money.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: record, correct and pay a claim's settlement, behind a fresh session`.

### Task 7: Reply and internal note

**Files:** Modify `claims-staff.ts`, the int test, the permission suite.

**Interfaces:**
- Produces: `staffReplyToClaim` — `defineWrite(z.object({ claimId, body: z.string().trim().min(1).max(2000) }), { idempotent: { action: "claim.reply" } })`, `claims.update`, any sent status, no assignee or version check; inserts the staff message, bell `claim.message` "You have a new message" / "{display name} replied to {reference}.", audit `claim.replied {messageId}`; returns `{ messageId }`. `staffAddClaimNote` — same shape with `note` 1–1,000, internal `note` event, audit `claim.note_added {eventId}`; returns `{ eventId }`. Neither bumps `version`.

- [ ] **Step 1: Write the failing tests:** `reply on an unassigned claim is allowed and rings the bell`; `reply on your own claim is refused`; `reply on a draft is not found`; `a note is internal and never reaches the customer's getMyClaimPage`; `neither bumps version`; `replays answer once`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/server/data` PASS.
- [ ] **Step 5: Commit** `feat: staff reply to the customer and add internal notes on a claim`.

**Checkpoint review 1** (one Sonnet reviewer over Tasks 1–7: the data layer, transactions, refusals and the permission suite). Fix findings before Task 8.

### Task 8: The customer's tracker after a reopen

**Files:** Modify `src/features/claims/claim-page-model.ts`, `src/features/claims/claim-page-model.test.ts`, `src/features/claims/claim-page.browser.test.tsx` (one reopened fixture in `claim-page.fixtures.ts`).

**Interfaces:**
- Consumes: none new. Changes `trackerStages` (decision time is the **latest** `approved`/`declined` change, and a decision made before the latest change to `assessing` doesn't count), `declineNoteOf` (latest change to `declined`), and the Activity line for a `status_changed` from `declined` to `assessing`: "Claim reopened".

- [ ] **Step 1: Write the failing tests:** `a reopened claim shows Decision still to come`; `decline, reopen, approve shows Approved with the approval's time`; `the latest decline note wins`; `activity says Claim reopened`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/claims` PASS.
- [ ] **Step 5: Commit** `fix: the claim tracker follows the latest decision, so a reopened claim reads right`.

### Task 9: One console for `/staff` and `/admin`, the Claims nav, and staff landing

**Files:**
- Modify: `src/routes/_staff.tsx` (render `StaffConsole` around `Outlet`, `beforeLoad` adds `staffConsole`, loader `{data, now}`; `current` from the path: `/staff/claims` → `"claims"`), `src/routes/_staff/admin.tsx` (becomes a plain `Outlet` route), `src/routes/_staff/staff.tsx` (→ redirect to `/staff/claims`), `src/features/staff/types.ts` (`nav.claims: { unassigned: number } | null`), `src/features/staff/StaffConsole.tsx` (Claims first, `Icon/file-text`, badge), `src/server/data/review-moderation.ts` (`getStaffConsole` fills `nav.claims` from `staffClaimCounts` when `claims.read_all`), `src/routes/_auth/login.tsx` (no `redirect` param → `redirectTo="/signed-in"`), `src/features/staff/staff-console.browser.test.tsx`
- Create: `src/routes/signed-in.tsx` (`beforeLoad`: `getStaffAccess()`; `"staff"` with claims access → `/staff/claims`; otherwise `/account`). Use a small `getLandingFn` in `src/features/staff/access.ts` returning `"/staff/claims" | "/account"` from the actor's permissions.
- Run `vp run generate-routes` and re-append the Register block to `routeTree.gen.ts`.

- [ ] **Step 1: Write the failing tests:** browser `nav shows Claims first with its badge for a handler`; `a handler's nav has only Claims`; `admin nav order is Claims, Reviews, Staff, Audit log`. Integration (`access.int.test.ts`): `landing is /staff/claims for a handler and admin, /account for a customer and a staff member with no claims access`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/staff src/features/auth` PASS.
- [ ] **Step 5: Commit** `feat: one staff console for /staff and /admin with Claims first, and staff land on their claims`.

**Checkpoint review 2** (Sonnet, Tasks 8–9: shipped customer tracker and the console/route move).

### Task 10: The queue page and dialogs' building blocks

**Files:**
- Create: `src/features/staff/claims/ClaimQueue.tsx`, `ClaimRow.tsx`, `NoClaimAccess.tsx`, `search.ts` (URL search schema: `owner` default `unassigned`, `status` default `open`), `claims-console.css`, `claims-console.fixtures.ts`, `claim-queue.browser.test.tsx`; `src/routes/_staff/staff/claims.index.tsx` (loader: page + counts + handlers for admins; 30 s `use-live-refresh`)
- Modify: `src/features/staff/server.ts` (GET fns `staffListClaimsFn`, `staffClaimCountsFn`, `staffAssignableHandlersFn`, `staffGetClaimFn`; POST fns for every Task 4–7 write, each `noStore()` and lazy-importing `claims-staff`), `src/features/staff/claims/types.ts` (`ClaimActions` props interface: `loadMore`, `assign`, `reassign`, `move`, `saveSettlement`, `markPaid`, `reply`, `note`, `fileUrl`)

- [ ] **Step 1: Write the failing tests** (frames `367:16041`, `367:16250`, `367:16398`, `367:16842`, `367:16990`, `367:23802`): `tabs show Unassigned and Mine counts`; `a handler has no Handler select, an admin does`; `rows show reference, product and policy, customer, status label, handler or Unassigned, sent time and age`; `flags show New message and New files`; `Show more claims appends the next page`; `empty Unassigned and no-match states, with Clear filters`; `no-access card`; at 390px `rows become cards and filters fold behind Filters (n)`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/staff/claims/claim-queue.browser.test.tsx` PASS.
- [ ] **Step 5: Commit** `feat: the staff claims queue with owner and status filters`.

### Task 11: The claim page

**Files:**
- Create in `src/features/staff/claims/`: `StaffClaimPage.tsx`, `ClaimHeader.tsx`, `CustomerCard.tsx`, `SettlementCard.tsx`, `Timeline.tsx`, `Composer.tsx`, `ApproveDialog.tsx`, `DeclineDialog.tsx`, `ReopenDialog.tsx`, `SettlementDialog.tsx`, `MarkPaidDialog.tsx`, `ReassignDialog.tsx`, `use-claim-write.ts` (idempotency key per open dialog; `CLAIM_CHANGED` → inline alert with Reload; `SESSION_NOT_FRESH` → 6.8b's `ConfirmDialog`, then the same write with the same key), `claim-page.browser.test.tsx`; route `src/routes/_staff/staff/claims.$reference.tsx` (loader `staffGetClaimFn`; 30 s `use-live-refresh`, keeping the composer's text)
- Reuse: 6.6's `PhotoGrid`/`DocumentList`/`ThirdParties` read-only parts (pass `fileUrl` from `ClaimActions`), `status-labels.ts`, `money.ts`.

- [ ] **Step 1: Write the failing tests** (frames in the spec table): `received unassigned shows only Assign to me with its line`; `assessing shows Approve and Decline for the holder, Reassign for an admin`; `approved shows Record settlement, then the card with Edit settlement and Mark as paid`; `paid shows the paid line and no actions`; `declined shows the reason chip as Internal and Reopen`; `internal timeline items carry Internal and the lock`; `composer tabs switch the button and hint`; `decline dialog errors: Choose a reason, Write at least 10 characters`; `settlement dialog parses money and never shows a negative payout` ("1,840.00" and excess "250" → "Payout £1,590.00"; excess "2000" with amount "100" → "£0.00" and the hint); `expected date defaults to 3 working days`; `CLAIM_CHANGED shows the reload alert`; `not fresh opens Confirm it's you and retries`; `a customer message body with <b> shows as text`; `toasts: Assigned to you…, Reply sent., Settlement saved., … marked as paid.`; focus and Escape in each dialog.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/staff src/features/claims` PASS; then the whole browser project together (~30 s) with no `vp dev` running.
- [ ] **Step 5: Commit** `feat: the staff claim page with decisions, settlement, replies and notes`.

### Task 12: E2E, docs and done-markers

**Files:**
- Create: `e2e/staff-claims.spec.ts`
- Modify: `e2e/db.ts` (only if a helper is missing; reuse `makeStaffAdmin`, `deactivateStaff`), `.github/workflows/e2e.yml` (run the new spec), the spec's Status and "Notes from the build", `phase.md` 6.10 row → done, `build-plan.md` 6.10 box, the phase testing table rows already name 6.10.

- [ ] **Step 1: Write the E2E** (the staff recipe: fresh account → `makeStaffAdmin` → 2FA set-up → act → `deactivateStaff`): the customer submits a car claim through the steps (6.5's flow); the staff member opens `/staff/claims`, finds it under Unassigned, presses Assign to me, sends a reply, approves, records a settlement (Confirm it's you on the way), marks it paid; the customer's claim page shows Being assessed → Approved with "Your payout of £… is scheduled for …" → Paid, the reply in the thread and the bell's notifications. axe on the queue, the claim page and each dialog at 390, 768, 1440.
- [ ] **Step 2:** Run locally on `dev` against your own server's port (check port 3000 first): `vp exec playwright test e2e/staff-claims.spec.ts` → PASS. `vp check`, `vp test` (all projects) → PASS.
- [ ] **Step 3:** Docs: spec Status "done (E2E passed locally on `dev`, {date}; preview to check)", "Notes from the build" (where the code is, anything changed from the spec), phase row and build-plan box.
- [ ] **Step 4: Commit** `test: the claim journey from customer to handler and back, and 6.10 marked done`.

**Final review:** one Sonnet reviewer over the whole branch before the PR, then the PR from `.github/pull_request_template.md` (Slice, Done when, Preview, Checks), mentioning 6.9's phone check.
