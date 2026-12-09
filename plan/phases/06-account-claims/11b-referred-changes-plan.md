# 6.11b Referred policy changes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer sends a referred policy change for review; a handler approves it with a loading or declines it in 6.11's queue; the customer confirms and pays through 6.3b's flow; the approval stays on the policy, tied to the risk it covered, for later changes and the renewal.

**Architecture:**
- **Rating (pure):** `eligibility` gains an all-hits form with each hit's driver position and figure; `priceQuote()` gains `approvals` (hits a person accepted) beside 6.11's `loadingPercent` and `underwriterApproved`.
- **Data:** migration 0037 extends `underwriting_decisions` (a decision on a quote item **or** a policy change), adds `policy_approvals`, `policies.loading_percent`, three `policy_changes` statuses and `approved_change_id`. `policy-approval-rows.ts` owns approvals (pending → live → cleared) and the policy's loading; `StoredPolicy` carries them so `itemRequest()` (changes and renewal) prices with them.
- **Writes:** customer `sendMyChangeForReview`, `withdrawMyChange`, `priceMyApprovedChange` in `src/server/policy-changes/writes.ts`; staff reads and `staffDecideChangeReferral` in `src/server/data/change-referrals.ts`. Confirm, top-up, webhook and abandon stay 6.3b's, working on an ordinary `priced` row linked to the approved one.
- **UI:** 6.11's queue gains a Type filter and change rows; a change page; the change dialog's review state; the policy page's waiting card.

**Tech Stack:** TanStack Start, Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe, Stripe (test mode).

**Spec:** [11b-referred-changes.md](11b-referred-changes.md). **Brief:** `11b-figma-brief.md` (Task 1).

## Global Constraints

- Only the **after** side's `referred` outcome can be sent for review; a referred before-side (with no approval covering it) or any declined side stays `CANT_CHANGE_ONLINE`.
- `underwriting_decisions` is append-only, with exactly one of `quote_item_id`, `policy_change_id` set. Every 6.11 read of it filters `quote_item_id is not null`.
- `policy_approvals` rows are inserted, then only `live_from`, `cleared_at`, `cleared_by_change_id` may be set (trigger).
- An approval **accepts** a hit when `reason_code` matches, the subject matches (driver row ↔ the hit's driver position; vehicle and property hits have no driver), and the approval's `approved_figure` is null or ≥ the hit's figure. Decline rules are never accepted.
- `policies.loading_percent` = the loading of the newest live approval, null when none live; a newer approval replaces it, never stacks.
- Approval lasts until `min(decision day + 30, ends_on − 1)` (London days); expired approved rows become `abandoned` with `failure_reason = 'expired'` when next read.
- Customers never see a threshold or figure; staff do (6.11's `REASON_COPY` / `staffReasonLine`).
- Copy (curly apostrophes in UI): dialog "We need to check this change before we can make it."; button "Send for review"; one-waiting refusal "You already have a change waiting for review."; card title "Change waiting for review"; approved "Approved: confirm by {7 Jan}"; stale "Your change for review was withdrawn because your policy changed. Please send it again."; declined "We can’t make this change"; bell title "Your change has been reviewed", bodies "Good news: we can make your change." / "Sorry, we can’t make this change."; staff "This change is no longer waiting"; no-band approve "This car can’t be priced on the policy’s rates".
- `REFERRAL_DECIDED` (6.11) for a change decided twice.
- Only `src/server/data/` touches tables; helpers used inside another write go in `*-rows.ts`. `src/features/**` imports no server module; server modules are imported inside handlers.
- `updated_at` moves on every UPDATE; compare at ms.
- Stage files by name; every commit ends with the Claude and Opsed Solutions co-author trailers. Don't run browser tests or the build while `vp dev` is up.

## Review Focus

1. **The approval survives a closed dialog, a price move and an expired top-up checkout**, and the customer can confirm again the same day. Pinned in Task 8 (`closing the dialog keeps the approval`, `PRICE_CHANGED keeps the approval`, `an expired top-up keeps the approval`).
2. **Another change applies while one waits or is approved:** the waiting one is withdrawn as stale and a handler deciding it after gets "This change is no longer waiting". Pinned in Task 5 (`an applied change withdraws the waiting one`) and Task 7 (`deciding a stale change refuses and withdraws it`).
3. **Swapping the approved Mercedes for a Fiesta** clears its approval and the loading (the next renewal has none); swapping to another group-47 car refers again. Pinned in Task 8 (`replacing the approved car clears its approvals and the loading`, `another high-group car refers again`).
4. **A change that trips two rules** confirms without re-referring; a named driver's birthday that crosses `refer_age_min` while approved offers Send for review again. Pinned in Task 2 (`all hits are listed`) and Task 8 (`a two-rule change confirms`, `a new hit at Confirm offers review again`).
5. **A renewal of a policy with an approved named driver** copies the approval to the renewal's own driver row and prices with the loading; a bought 6.11-approved quote's policy can be changed without referring. Pinned in Task 9 (`renewal remaps the driver approval`, `a policy from an approved quote changes without referring`).

---

### Task 1: Figma brief and frames

**Files:** Create `plan/phases/06-account-claims/11b-figma-brief.md`.

- [ ] **Step 1:** Write the brief (format of `11-figma-brief.md`): frames for the queue with the Type filter and a change row (web, phone); change page waiting / approved / declined / `vehicle_not_rated` (web, phone); approve dialog on a change (preview shows today's top-up or instalment); change dialog's review state; policy page cards: waiting, approved, declined, stale (web, phone). Reuse 6.11 frames (`370:23620`…) and 6.3b dialogs (`183:3784`).
- [ ] **Step 2:** Draw the frames in Figma (load `/figma-use` first) beside 6.11's; add a handoff note; record node IDs in the spec's Figma table.
- [ ] **Step 3:** Damion reviews the frames. **Stop here until he approves.**
- [ ] **Step 4: Commit** `docs: 6.11b Figma brief and frames`.

### Task 2: Rating: every hit, approvals, `vehicle_not_rated`

**Files:** Modify `src/features/rating/eligibility.ts`, `src/features/rating/price-quote.ts`, `src/features/rating/price-quote.test.ts`, `src/features/rating/eligibility.test.ts` (create if absent), `src/server/db/schema/values.ts` (`reasonCodes` + `vehicle_not_rated`), `src/features/rating/reason-copy.ts` (+ `REASON_CODES_BY_PRODUCT.car`), `src/features/rating/reason-copy.test.ts`; `src/server/policy-changes/price.ts` (`priceNewSide` returns `reasonCode: "vehicle_not_rated"` instead of null).

**Interfaces:**
- Produces in `eligibility.ts`: `export interface Hit { outcome: "referred" | "declined"; reason: ReasonCode; driver: "main" | number | null; figure: number | null }` and `carHits(t, i): Hit[]`, `homeHits`, `businessHits` (every rule that fires, declines first, in today's order). `carEligibility` etc. stay, now `hits[0] ?? null` (unchanged behaviour).
- Figures (higher is riskier; else null): `high_insurance_group` → group; `high_vehicle_value` → value pence; `past_claims` → count; new-licence rule → group; older-driver rule → that driver's age; `high_rebuild_cost` → rebuild pence; high contents → contents pence; `high_turnover` → turnover pence; `many_employees` and the band-E rule → employees; `old_property` → null; `premium_above_max` → null.
- Produces in `price-quote.ts`: `export interface AcceptedHit { reason: ReasonCode; driver: "main" | number | null; maxFigure: number | null }`; `QuoteItemRequest.approvals?: AcceptedHit[]`. Eligibility becomes: the first referred hit not accepted (declines always count first); `premium_above_max` is skipped when an approval with that reason exists.
- `REASON_COPY.vehicle_not_rated`: staff "No rating band for this car in this rating version"; customer "We need to check the details of this car".

- [ ] **Step 1: Write the failing tests:** `all hits are listed` (a car at group 47 with a 2-claim history → `high_insurance_group` and `past_claims`, figures 47 and 2); `carEligibility still returns the first hit`; `an approval accepts a hit at or below its figure` (group 47 approved at 47 → quoted); `a higher figure refers again` (approved 45, car 47 → referred `high_insurance_group`); `an approval for another driver doesn't accept` (approved driver 1, hit on driver 2 → referred); `declines are never accepted`; `approvals plus loading prices with the factor`; `REASON_COPY is complete` (existing test now covers `vehicle_not_rated`).
- [ ] **Step 2:** `vp test src/features/rating` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `vp test src/features/rating src/server/policy-changes/car-change.int.test.ts` → PASS (calibration unchanged; the no-band test now expects `vehicle_not_rated`).
- [ ] **Step 5: Commit** `feat: rating lists every rule a risk trips and accepts the ones an underwriter approved`.

### Task 3: Migration 0037 and the data contract

**Files:**
- Modify: `src/server/db/schema/underwriting.ts`, `src/server/db/schema/policies.ts` (new `policyApprovals` table here), `src/server/db/schema/values.ts` (`policyChangeStatuses` + `referred`, `approved`, `declined`; `approvalSubjects = ["vehicle", "driver", "property", "business"]`), `src/server/db/schema/relations.ts`, `src/server/db/data-contract.ts`, `src/server/db/constraints.int.test.ts`, `src/server/data/referrals.ts`, `src/server/data/quotes.ts`, `scripts/seed/*` (filter only)
- Create: `drizzle/0037_referred_changes.sql` (generated, then a custom part for the trigger)

**Interfaces (columns):**
- `underwriting_decisions`: `quote_item_id` nullable; `policy_change_id uuid` → `policy_changes.id` restrict; check `underwriting_decisions_one_subject_check: num_nonnulls(quote_item_id, policy_change_id) = 1`; index on `policy_change_id`.
- `policy_changes`: `approved_change_id uuid` → `policy_changes.id` restrict, null; unique index `policy_changes_one_waiting_per_policy (policy_id) where status in ('referred','approved')`; index `(status, created_at, id)`.
- `policies.loading_percent smallint` null, check 0–100.
- `policy_approvals`: `id`, `policy_id` → policies restrict, `reason_code` (reasonCodes check), `subject` (approvalSubjects check), `subject_key text` (registration or catalogue variant id; `drivers.id`; `properties.id`; `businesses.id`), `driver_id uuid` null (for matching; = `subject_key` for drivers), `approved_figure bigint` null, `loading_percent smallint not null` (0–100), `underwriting_decision_id` → underwriting_decisions restrict, `source_change_id` → policy_changes null, `live_from timestamptz` null, `cleared_at timestamptz` null, `cleared_by_change_id` → policy_changes null, `created_at`; index `(policy_id) where cleared_at is null`. Trigger `policy_approvals_guard` (BEFORE UPDATE): refuse unless only `live_from`, `cleared_at`, `cleared_by_change_id` change, each from null; DELETE refused (`refuse_change()`).
- Data contract: `underwriting_decisions` grain "one underwriting decision on a quote item or a policy change"; `policy_approvals` copied, change column `created_at` with the cleared columns noted (or whatever the contract test accepts for a guarded table); new columns on `policies`, `policy_changes`.

- [ ] **Step 1: Write the failing tests** (`constraints.int.test.ts`): `a decision needs exactly one of quote item and policy change`; `a policy holds one waiting change`; `policy_approvals refuses edits other than going live and clearing`; `policy_approvals refuses delete`; `loading_percent outside 0–100 is refused`; `vehicle_not_rated is a valid reason`. And in `referrals.int.test.ts`: `change decisions never appear in the quote queue, counts or saved quotes`.
- [ ] **Step 2:** `vp test src/server/db src/server/data/referrals.int.test.ts` → FAIL.
- [ ] **Step 3:** `vp run db:generate` → `0037_referred_changes.sql`; append the trigger by hand; add `quote_item_id is not null` to 6.11's reads (`distinct on` included) and the seed's.
- [ ] **Step 4:** Same command → PASS; `vp run db:check` clean.
- [ ] **Step 5: Commit** `feat: underwriting decisions on policy changes, policy approvals and a policy loading`.

### Task 4: Approvals on the policy, priced everywhere

**Files:**
- Create: `src/server/data/policy-approval-rows.ts`, `src/server/data/policy-approval-rows.int.test.ts`
- Modify: `src/server/data/policy-change-rows.ts` (`StoredBase` gains `loadingPercent: number | null`, `approvals: LiveApproval[]`, loaded in `loadPolicyForChange`), `src/server/policy-changes/price.ts` (`itemRequest` passes `loadingPercent` and `approvals` mapped to `AcceptedHit`, driver ids → positions by the stored driver order), `src/server/data/policy-version-rows.ts` (`PolicySnapshotV3` = V2 + `loadingPercent: number | null`, `approvals: { reasonCode; subject; approvedFigure }[]`; readers treat V1/V2 as none)

**Interfaces:**
- `LiveApproval = { id: string; reasonCode: ReasonCode; subject: ApprovalSubject; subjectKey: string; driverId: string | null; approvedFigure: number | null; loadingPercent: number }`
- `liveApprovals(tx, policyId): Promise<LiveApproval[]>`
- `insertApprovals(tx, policyId, rows: NewApproval[], opts: { live: boolean; decisionId: number; sourceChangeId: string | null; loadingPercent: number }): Promise<void>`
- `makeLive(tx, sourceChangeId, now): Promise<void>` (pending rows of that change)
- `clearApprovals(tx, policyId, where: { subject: ApprovalSubject; subjectKey?: string }, changeId: string, now): Promise<void>`
- `syncLoading(tx, policyId): Promise<number | null>` (sets `policies.loading_percent` from the newest live approval)
- `approvalsFromHits(hits: Hit[], subjects: { vehicleKey: string; driverIds: string[]; propertyId?: string; businessId?: string }): NewApproval[]` (referred hits only; driver position → id)

- [ ] **Step 1: Write the failing tests:** `pending approvals don't price until live`; `a live approval lets a later change price without referring` (stored policy with a group-47 car and a live approval at 47 → `priceChange` add-driver quoted, both sides carry the loading factor); `syncLoading takes the newest live approval and clears to null`; `clearing a driver's approval leaves the car's`; `a version written with a loading reads back on the snapshot`.
- [ ] **Step 2:** `vp test src/server/data/policy-approval-rows.int.test.ts src/server/policy-changes` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same → PASS (existing 6.3b/c/d/e tests unchanged: no approvals = today's prices).
- [ ] **Step 5: Commit** `feat: a policy's approvals and loading price every later change`.

**Checkpoint review 1** (Sonnet, Tasks 2–4: rating, schema, approvals).

### Task 5: The customer sends, withdraws, and goes stale

**Files:** Modify `src/server/policy-changes/writes.ts` (+ `sendMyChangeForReview`, `withdrawMyChange`; `price` returns `status: "review"` with `reasonLine` when only the after side refers), `src/server/policy-changes/apply.ts` (`changePolicy` withdraws any `referred`/`approved` change of the policy other than its own source, `failure_reason = 'stale'`), `src/server/policy-changes/cancel.ts` (scheduling a cancellation does the same), `src/server/data/policy-change-rows.ts` (`waitingChangeFor(tx, policyId)`, `withdrawWaiting(tx, policyId, reason, exceptId?)`), `src/features/policy-changes/server.ts` (+ `sendMyChangeForReviewFn`, `withdrawMyChangeFn`), `src/features/policy-changes/copy.ts` (the copy above), `src/server/audit/actions.ts` (+ `policy.change_referred`, `policy.change_withdrawn`, entity `policy`), `src/server/data/permissions.int.test.ts`; test `src/server/policy-changes/review.int.test.ts`.

**Interfaces:**
- `PriceChangeResult` gains `| { status: "review"; message: string; reasonLine: string }` (customer line from `REASON_COPY`).
- `sendMyChangeForReview({ reference, change, idempotencyKey }) → { status: "sent"; changeId } | { status: "refused"; message }`: under the policy lock, re-prices; requires after-side `referred`; inserts the `referred` row (money columns 0, `settlement: "none"`) and the rater decision (`policy_change_id`, `decided_by` null); audit.
- `withdrawMyChange({ changeId }) → { status: "withdrawn" }`; only `referred` or `approved` own rows.

- [ ] **Step 1: Write the failing tests:** `an after-side referral prices as review with the customer line`; `a before-side referral stays can't change online`; `a declined after-side stays can't change online`; `send writes the referred row and the rater decision, and audits`; `a second send is refused with the one-waiting copy`; `send re-checks and refuses if it now quotes or declines`; `withdraw`; `an applied change withdraws the waiting one`; `scheduling a cancellation withdraws it`; `another customer can't send or withdraw` (permissions suite).
- [ ] **Step 2–4:** FAIL → implement → `vp test src/server/policy-changes src/server/data/permissions.int.test.ts src/server/audit` PASS.
- [ ] **Step 5: Commit** `feat: send a referred policy change for review, and withdraw it`.

### Task 6: Staff reads: the queue's Type filter, the change page, the preview

**Files:**
- Create: `src/server/data/change-referrals.ts`, `src/server/data/change-referrals.int.test.ts`
- Modify: `src/server/data/referrals.ts` (`staffListReferrals` takes `type: "all" | "quote" | "change"` and merges change rows; cursor gains `type`; quote rows for cover the customer holds are left out, using 6.1c's held-cover rule), `src/server/data/referral-rows.ts` (`waitingCount` counts both, minus held cover), `src/features/staff/referrals/types.ts` (`ReferralRow` becomes a union with `kind: "quote" | "change"`; `REFERRAL_TYPE_FILTERS`; `ChangeReferralView`, `ChangeReferralPreview`)

**Interfaces:**
- `staffGetChangeReferral({ id }) → ChangeReferralView` (`referrals.read`; the change summary, before/after risk, the policy, existing live approvals and loading, price before/after/after-with-loading from today's pricing, history from decisions on the change and earlier approvals on the policy, `canApprove: false` for `vehicle_not_rated`); writes `referral.viewed` (entity `policy_change`, 15-minute throttle); `assertNoConflict`.
- `staffPreviewChangeReferral({ id, loadingPercent }) → { afterPence; diffPence; settlement; amountPence; priceLine }` (`referrals.decide`; pending approvals from the change's hits, no writes).
- `changeSummary(kind, request, stored): string` in `src/features/policy-changes/summary.ts` (pure, shared by queue, page, card, email): "Replace car with Mercedes-AMG A 45 S", "Add driver: partner", "Remove driver: partner", "Move to M14", "Change cover to Plus", "Contents to £85,000", "Change security".

- [ ] **Step 1: Write the failing tests:** `type all merges quotes and changes oldest first with exact keyset paging`; `type change lists only changes`; `refused price checks never appear`; `a quote for cover now held is left out of list and count`; `the change page shows before and after, the policy and today's price`; `the preview prices with the loading and writes nothing`; `vehicle_not_rated can't be approved`; `own policy refused`; `referral.viewed throttled`; `changeSummary` unit cases.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/server/data/change-referrals.int.test.ts src/server/data/referrals.int.test.ts src/features/policy-changes` PASS.
- [ ] **Step 5: Commit** `feat: policy changes in the referral queue, with their own page and price preview`.

### Task 7: The handler decides a change

**Files:** Modify `src/server/data/change-referrals.ts` (+ `staffDecideChangeReferral`), `src/server/email/templates.ts`, `src/server/email/registry.ts` (+ `policy_change_approved` `{ name, policyReference, change, confirmBy, url }` subject "Your change to {policyReference} is approved"; `policy_change_declined` `{ name, policyReference, change, reason, url }` subject "An update on your change to {policyReference}"), `src/server/audit/actions.ts` (`referral.approved`/`declined` now also on entity `policy_change`); tests in `change-referrals.int.test.ts`, `src/server/email/registry.test.ts`.

**Interfaces:**
- `staffDecideChangeReferral({ id, decision: { outcome: "approve"; loadingPercent: number; note?: string } | { outcome: "decline"; reasonCode: ReasonCode; note?: string }, idempotencyKey })` (`referrals.decide`, `requireFresh`, `assertNoConflict`): lock the change; not `referred` → `REFERRAL_DECIDED`; `policies.version ≠ from_version` → withdraw stale, refuse "This change is no longer waiting". Approve: decision row, pending approvals via `approvalsFromHits` from the after side's hits on the policy's rating version today, `status = approved`, `outcome = quoted`. Decline: decision row, `status = declined`. Both: audit, `notify()` to `/account/policies/{reference}`, email job.

- [ ] **Step 1: Write the failing tests:** `approve writes the decision and pending approvals, no money`; `decline writes the reason`; `deciding twice returns REFERRAL_DECIDED`; `deciding a stale change refuses and withdraws it`; `own policy refused`; `double submit with one key decides once`; `bell and email for each outcome, no figure in the customer's`; `a two-rule change gets two pending approvals`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/server/data/change-referrals.int.test.ts src/server/email` PASS.
- [ ] **Step 5: Commit** `feat: a handler approves a policy change with a loading or declines it`.

### Task 8: The customer confirms an approved change

**Files:** Modify `src/server/policy-changes/writes.ts` (+ `priceMyApprovedChange`; `confirm` path unchanged except the link), `src/server/policy-changes/price.ts` (`priceChange(stored, change, tables, today, extra?: { pending: AcceptedHit[]; loadingPercent: number })` → after side only), `src/server/policy-changes/apply.ts` (on applying a row with `approved_change_id`: approved row → `applied` (same `to_version`), `makeLive`, `syncLoading`; on any `car_replaced` clear `vehicle` approvals, on `driver_removed` that driver's, on `home_contents`/`home_security` keep unless the figure rose past it (then the change was referred anyway)), `src/server/data/policy-change-rows.ts` (`expireApprovals(tx, policyId, today)`, called by the policy read, the queue and `priceMyApprovedChange`), `src/features/policy-changes/server.ts` (+ `priceMyApprovedChangeFn`); test `src/server/policy-changes/approved.int.test.ts`.

**Interfaces:**
- `priceMyApprovedChange({ changeId }) → PriceChangeResult` (the approved row's request, locked; priced today with its pending approvals and loading; writes a `priced` row with `approved_change_id`; a new unaccepted hit → `status: "review"`; declined → refused).
- The approved row is never set to `priced` or `abandoned` by 6.3b's paths.

- [ ] **Step 1: Write the failing tests:** `annual: pays after × 1.2 − before, pro-rata with IPT, through the top-up and webhook`; `annual refund`; `monthly: instalments change`; `applying makes the approvals live, sets the loading and marks the approved row applied`; `closing the dialog keeps the approval`; `PRICE_CHANGED keeps the approval`; `an expired top-up keeps the approval`; `a two-rule change confirms`; `a new hit at Confirm offers review again`; `the approval expires after 30 days or the day before ends_on`; `replacing the approved car clears its approvals and the loading`; `another high-group car refers again`; `a later add-driver prices both sides with the loading`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/server/policy-changes` PASS.
- [ ] **Step 5: Commit** `feat: confirm and pay an approved policy change, with its approval kept on the policy`.

### Task 9: Purchase, renewal and the backfill

**Files:** Modify `src/server/quote/purchase.ts` (`writePurchase`: for each bought item whose latest decision is a handler's `quoted`, write live approvals from its rebuilt inputs' hits on its own rating version, with that loading, and `syncLoading`), `src/server/renewals/offer.ts` (price with the policy's approvals and loading; no offer when an unaccepted hit remains), the renewal purchase (`purchaseRenewal`: copy live approvals to the new policy, drivers remapped by order main-then-named, property/business by the renewal item's rows; `syncLoading`); create `scripts/backfill-approvals.ts` + `package.json` `db:backfill-approvals` (idempotent: skips policies with any approval row); tests `src/server/renewals/approvals.int.test.ts`, `src/server/quote/purchase-approvals.int.test.ts`.

- [ ] **Step 1: Write the failing tests:** `a policy from an approved quote changes without referring`; `its loading is the decision's`; `renewal prices with the loading and offers`; `renewal remaps the driver approval`; `a renewal with a new unaccepted hit gets no offer`; `the Review renewal reason ignores the loading`; `backfill writes approvals once and is safe to rerun`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/server/renewals src/server/quote` PASS.
- [ ] **Step 5: Commit** `feat: approvals carry from an approved quote into its policy and into the renewal`.

**Checkpoint review 2** (Sonnet, Tasks 5–9: writes, money, renewal).

### Task 10: Customer UI: review state and the policy page card

**Files:** Modify `src/features/policy-changes/ChangeDialog.tsx`, `ChangeDialogs.tsx`, `HomeDialogs.tsx`, `ChangeCarDialog.tsx`, `use-change-price.ts` (the `review` state: message, reason line, Send for review, Back), `src/features/account/PolicyDetailPage.tsx` (+ `WaitingChangeCard.tsx` in `src/features/policy-changes/`: waiting / approved with Confirm change / declined with Dismiss / stale notice), `src/server/data/policies.ts` (`getMyPolicy` returns `waitingChange: { id; summary; status; sentOn; confirmBy; reasonLine; stale } | null` after `expireApprovals`), `src/features/policy-changes/policy-changes.browser.test.tsx`. Dismiss and the stale notice's "seen" are client-only (`localStorage` keyed by change id, try/catch) *(builder's call within the spec)*.

- [ ] **Step 1: Write the failing tests:** `a referred change shows Send for review with the customer reason`; `sending shows the waiting card`; `Withdraw`; `approved card opens the read-only dialog priced with the loading`; `declined card shows the reason and Dismiss`; `stale notice shows once`; axe on the card at 390 and 1440.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/policy-changes src/features/account` PASS.
- [ ] **Step 5: Commit** `feat: the customer sends a change for review and confirms it once approved`.

### Task 11: Staff UI: Type filter, change rows, change page

**Files:** Modify `src/features/staff/referrals/ReferralQueue.tsx`, `search.ts` (`type` default `all`), `referrals.fixtures.ts`, `referral-queue.browser.test.tsx`; create `src/features/staff/referrals/ChangeReferralPage.tsx`, `change-referral-page.browser.test.tsx`, route `src/routes/_staff/staff/referrals.change.$id.tsx` (loader + 30 s refresh, `private, no-store`); `src/features/staff/server.ts` (+ `staffGetChangeReferralFn`, `staffPreviewChangeReferralFn`, `staffDecideChangeReferralFn`); reuse `ReferralDialogs.tsx` (approve preview shows the customer's settlement line). Run `vp run generate-routes` and re-append the Register block.

- [ ] **Step 1: Write the failing tests** (the Task 1 frames): `Type filter in the URL`; `a change row shows the summary, Policy change tag, staff reason and Sent time`; `the change page shows the change beside the policy, the price and history`; `approve preview shows the top-up or instalment line`; `Approve disabled with the no-band line`; `REFERRAL_DECIDED and no-longer-waiting alerts`; phone layout at 390.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/staff` PASS; then the whole browser project together with no `vp dev` running.
- [ ] **Step 5: Commit** `feat: policy changes in the staff referral queue and their decision page`.

### Task 12: E2E, docs and done-markers

**Files:** Create `e2e/referred-changes.spec.ts`; modify `e2e/db.ts` only if a helper is missing (reuse `makeStaffAdmin`, `deactivateStaff`, `buy-policy.ts`), `.github/workflows/e2e.yml`, the spec's Status and "Notes from the build", `phase.md` 6.11b row → done, `build-plan.md` 6.11b box.

- [ ] **Step 1: Write the E2E:** an annual car customer (bought via the helper) replaces the car with the group-47 Mercedes-AMG A 45 S → Send for review → waiting card; a fresh staff account (6.10 recipe) filters Type: Policy change, approves at 20% (Confirm it's you) → the customer's card says Approved → Confirm change → pays the top-up in embedded Checkout (Stripe test card) → the policy shows the A 45 S; Add a driver then prices without "We need to check". axe on the queue, change page, dialog and card at 390, 768, 1440.
- [ ] **Step 2:** Check port 3000 first; run on your own server's port with `stripe listen` (local recipe): `vp exec playwright test e2e/referred-changes.spec.ts` → PASS. `vp check`, `vp test` → PASS.
- [ ] **Step 3:** Docs: Status "done (E2E passed locally on `dev`, {date}; preview to check)", notes, node IDs, phase row, build-plan box; note that Damion runs `db:migrate` then `db:backfill-approvals` on `dev`.
- [ ] **Step 4: Commit** `test: a referred policy change from review to approval to payment, and 6.11b marked done`.

**Final review:** one Sonnet reviewer over the whole branch, then the PR per `plan/git-workflow.md` (template sections, done-markers in the slice PR).
