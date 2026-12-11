# 6.3d Cancel policy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer cancels a car or home policy from its page: they pick a reason and the day cover ends, see the refund first, can undo it until that day, and on that day the policy is `cancelled` with Stripe settled, a version row, audit and an email.

**Architecture:**
- **One more change kind:** `cancellation` joins `PolicyChangeRequest` and goes through `priceMyPolicyChange` and `confirmMyPolicyChange` (spec decision 1). Its price isn't a re-price: a pure `cancellationQuote` works out the cooling-off state, the allowed end days and the refund.
- **Two new statuses:** `scheduled` (confirmed, waiting for its day) and `withdrawn` (undone, or overtaken by a lapse or the policy's end).
- **Applying:** `cancelPolicy` (new `cancel.ts`) sets the policy `cancelled`, writes version n+1, audit and the email. `settleCancellation` (in `settle.ts`) refunds and ends or shrinks the subscription. A cooling-off cancellation is applied in Confirm's request. Every other one is applied by the new daily job `policies.scheduled_cancellations`.

**Tech Stack:** TanStack Start (server functions), Drizzle + Postgres (drizzle-kit migrations), Stripe (`src/test/stripe-fake.ts` in tests), Vitest (`vp test`: unit, integration, browser), Playwright.

**Spec:** [03d-cancel-policy.md](03d-cancel-policy.md). Figma: 07 Dialog – Cancel policy `183:4409`; the Cancel policy card in 01 Policy overview `183:3673` (icon `x-circle`).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.3d-cancel-policy`, made from `staging`.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- Don't run browser tests or `vp build` while `vp dev` is running.
- Migration 0029 is never run against `dev` from this branch. Damion applies it, then the E2E runs locally with `stripe listen` + `vp dev`, following the memory recipe. Clear the sign-up limits with the allowed script first.

**Dates:**
- Every day is a London ISO day (`todayIso`).
- The chosen `endsOn` is the last day of cover, inclusive, as `policies.ends_on` is.
- `cancelled_at` is the start of the London day after `endsOn`. For cooling-off it's the moment of Confirm.
- "Cancelled {day}" shows the London day of `cancelled_at − 1 ms`, which gives the last day of cover for both kinds of cancellation and for 5.6b's unpaid ones.

**Money:**
- **Annual after cooling-off:** `refund = round(priceAfterPence × daysBetween(dayAfter(endsOn), policy.endsOn inclusive) ÷ termDays)`. `priceAfterPence` is the policy's current yearly money with IPT, as 6.3b's `priceBefore` reads it. `termDays` is counted as 6.3b's.
- **Cooling-off:** the refund is what's been paid for the policy, less refunds already made. In a bundle it's the policy's share (spec decision 8).
- **Monthly after cooling-off:** £0. **Any `claims` row other than `draft`:** £0.
- **Reasons:** `CANCELLATION_REASONS` in `values.ts`, in this order: `sold_or_moved`, `cheaper_elsewhere`, `no_longer_needed`, `unhappy`, `other`.

**Copy, verbatim:**
- **Card:** "Cancel policy" / "End your cover", icon `x-circle`, on both products' grids (car: fifth card; home: fourth).
- **Dialog:**
  - Title "Cancel policy".
  - Car warning (warning tone), title "Driving without insurance is illegal", body "Make sure you have new cover from the day this ends, or that the car is declared off the road (SORN)."
  - Home (info tone): "Your home won't be insured from the day after this. If you're moving, you'll need cover for your new home."
  - "Why are you cancelling?", placeholder "Choose a reason", with the reasons:
    - "I've sold the car" (car) / "I'm moving house" (home)
    - "I found cheaper cover"
    - "I don't need it any more"
    - "I'm not happy with Kerb"
    - "Something else"
  - "End my cover on".
  - The box, titled "Refund for unused cover" with the amount, has one of these lines:
    - monthly: "You pay monthly, so your last payment on {d MMM} covers you until {d MMM}."
    - annual: "For the {n} days after your cover ends."
    - cooling-off: "You're in your 14-day cooling-off period, so we'll refund everything you've paid."
    - claim: "There's no refund because a claim has been made on this policy."
  - Buttons "Keep my policy" (closes) and "Cancel policy" (danger).
- **Owed instalment:** "You have a payment due. Pay it in Manage payments, then you can cancel." "Manage payments" links to `/account/billing` with `reloadDocument`.
- **Scheduled state:**
  - The dates card: label "Ends", value `{d MMM yyyy}`, warning tone, button "Keep my policy".
  - In place of the grid: "Your policy ends on {d MMM yyyy}. Keep your policy to make changes."
- **Toasts:**
  - "Your policy will end on {d MMM yyyy}."
  - "Your policy is cancelled. We've refunded £{x}." (or "Your policy is cancelled." at £0)
  - "Your policy will carry on."
- **Emails:**
  - `cancellation_scheduled`: subject "Your policy will end on {day}", with the refund due then.
  - `cancellation_withdrawn`: "Your policy will carry on".
  - `policy_cancelled`: "Your policy has ended", with the refund and "It can take 5–10 working days to reach your card."
- **Every other refusal:** `CANT_CHANGE_ONLINE`.

**Audit** (entity `policy`; reason code, end day, refund pence; no names): `policy.cancellation_scheduled`, `policy.cancellation_withdrawn`, `policy.cancelled`.

**Out of 6.3d:** cancelling both policies in a bundle at once, re-pricing the other bundled policy, staff and Kerbie cancelling, and refusing a cancellation because of a claim.

## Review Focus

1. **Bundles in Stripe:** a monthly bundle whose other policy is active or lapsed keeps its subscription, shrunk by this policy's share. Only one with no other active or lapsed policy is cancelled. The `customer.subscription.deleted` webhook must then do nothing. The lock order is: the policy is updated before the Stripe call, in the same transaction, so the webhook waits on the row lock.
2. **The job running twice, or late:** an already-applied row is skipped. A row whose policy has lapsed, been cancelled or ended is withdrawn with no Stripe call. A day missed is applied the next day, with `cancelled_at` still the day after `endsOn`.
3. **Another change while one is scheduled:** refused by `ineligible`, on both price and confirm, and after a withdraw everything works again. Confirming twice with the same key gives one row.
4. **A top-up Checkout still open at Confirm:** a cancellation is refused while a change is `awaiting_payment` (`CHANGE_WAITING`), as 6.3b refuses a second change.
5. **Cooling-off edges:** the 14th day after purchase is inside; the 15th is outside. A policy not yet started is a full refund whatever the date. A home bought in a bundle refunds only its share.

---

### Task 0: Branch, docs commit and push

**Files:** `plan/phases/06-account-claims/03d-cancel-policy.md`, this plan, `plan/phases/06-account-claims/03c-car-and-home-changes.md` (status: "done (… Damion's manual check passed, 27 Nov 2026)"), `plan/phases/06-account-claims/phase.md` (6.3d row: link the spec).

- [ ] **Step 1:** On `slice/6.3d-cancel-policy`, commit `docs(account): 6.3d cancel policy spec and plan`. Push with `-u`.

---

### Task 1: The kind, the statuses, migration 0029 and the request

**Files:**
- Modify: `src/server/db/schema/values.ts`, `src/features/policy-changes/request.ts`, `src/features/policy-changes/schema.ts`, `src/server/audit/actions.ts` (+ its snapshot), `src/server/data/policy-version-rows.ts`, `src/server/db/data-contract.ts`
- Create: `drizzle/0029_policy_cancellation.sql` (`vp run db:generate`)
- Test: `src/features/policy-changes/schema.test.ts`, `src/server/db/policy-changes-checks.int.test.ts` (extend the 0028 kind test, or create it beside it)

**Interfaces:**
- Produces:
  - `CANCELLATION_REASONS` and `type CancellationReason`. `policyChangeKinds` gains `"cancellation"`; `policyChangeStatuses` gains `"scheduled"` and `"withdrawn"`.
  - `PolicyChangeRequest` gains `{ kind: "cancellation"; reason: CancellationReason; endsOn: string }`.
  - The schema checks `endsOn` is an ISO day ≥ `today`, and the reason is in the list. The range and month-end rules are the server's (Task 3).
  - `PolicySnapshotV2.cancellation?: { reason: CancellationReason; endsOn: string; refundPence: number; coolingOff: boolean }`.
  - The three audit actions.
- Every exhaustive switch on `kind` gains a `cancellation` branch. Until Task 3, `refusedChange` refuses it with `CANT_CHANGE_ONLINE`.

- [ ] **Step 1: Write the failing tests.**
  - `schema.test.ts`:
    - "accepts a cancellation with a listed reason and an end day from today"
    - "refuses an unknown reason, a past end day and a malformed day"
  - The checks test: "the kind check accepts cancellation, and the status check accepts scheduled and withdrawn"
- [ ] **Step 2:** Run `vp test src/features/policy-changes src/server/db`. Expected: FAIL.
- [ ] **Step 3:** Implement. Generate the migration, then read it: it should drop and re-add the two checks and nothing else.
- [ ] **Step 4:** Run `vp check` and `vp test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(policy-changes): the cancellation kind, its statuses and migration 0029`.

---

### Task 2: Cancellation maths

**Files:** Create `src/server/policy-changes/cancellation.ts`, `src/server/policy-changes/cancellation.test.ts`.

**Interfaces:**
- Produces:
  - `coolingOffLastDay(purchasedOn: string): string`: the purchase day + 14.
  - `monthlyEndDays(instalments: { dueOn: string; status: string }[], today: string, policyEndsOn: string): string[]`. These are the day before each `scheduled` instalment's `dueOn` that's after `today`, then `policyEndsOn`, ascending. The first is the paid-through day.
  - `interface CancellationFacts { purchasedOn: string; startsOn: string; endsOn: string; plan: "annual" | "monthly"; priceAfterPence: number; paidPence: number; hasClaim: boolean; instalments: { dueOn: string; status: string }[] }`
  - `type CancellationQuote = { coolingOff: boolean; endsOn: string; endDays: string[] | null; refundPence: number; unusedDays: number }`
  - `cancellationQuote(facts: CancellationFacts, wantedEndsOn: string, today: string): CancellationQuote | { refused: string }`
    - **Cooling-off,** or a policy not yet started: `endsOn` = today, refund = `paidPence`, `endDays` null.
    - **Annual:** `wantedEndsOn` must be in [today, `facts.endsOn`].
    - **Monthly:** `wantedEndsOn` must be one of `endDays`.
    - A claim makes the refund 0.

- [ ] **Step 1: Write the failing tests** (`cancellation.test.ts`):
  - "the 14th day after purchase is cooling-off, the 15th isn't"
  - "a policy not started yet refunds everything, whatever the date asked"
  - "annual: the refund for the days after the end day, pro-rata on the term, leap year included"
  - "annual: ending on the policy's last day refunds 0"
  - "monthly: the end days are each month's last paid-for day, then the policy's end, and refund 0"
  - "monthly: a day that isn't a month end is refused"
  - "a claim makes every refund 0, cooling-off too"
- [ ] **Step 2:** Run `vp test src/server/policy-changes/cancellation.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with `daysBetween`, and with `dayAfter` from `#/features/account/overview-model` (move it to `money.ts` if importing an account model from the server reads wrong).
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(policy-changes): cooling-off, end days and the cancellation refund`.

---

### Task 3: Pricing a cancellation, and who can cancel

**Files:**
- Modify: `src/server/data/policy-change-rows.ts`, `src/server/policy-changes/eligibility.ts`, `src/server/policy-changes/writes.ts` (the `price` branch)
- Test: `src/server/policy-changes/cancel-price.int.test.ts` (create)

**Interfaces:**
- Consumes: Task 2's `cancellationQuote`.
- Produces in `policy-change-rows.ts`:
  - `StoredBase` gains `purchasedOn: string` (London day of `policies.created_at`), `hasClaim: boolean`, `instalments: { dueOn: string; status: string }[]`, and `scheduledCancellation: { changeId: string; endsOn: string } | null`.
  - `paidForPolicyPence(tx: Tx, stored: StoredPolicy): Promise<number>`: the policy's share of the quote's succeeded payments, plus its applied top-ups, less its applied refunds.
- Produces in `eligibility.ts`:
  - `ineligible` refuses any change while `scheduledCancellation` is set.
  - `cancellationRefusal(stored): string | null` returns:
    - the owed-instalment copy for a monthly policy with an owed instalment;
    - `CHANGE_WAITING` while a change is `awaiting_payment`;
    - `CANT_CHANGE_ONLINE` for anything not active or already ended.
- Produces in `writes.ts`:
  - `PriceChangeResult`'s `priced` variant gains `cancellation: CancellationQuote | null`.
  - A cancellation writes a `priced` row with `settlement` set to `"refund"` (refund > 0) or `"none"`, and `amountPence` = the refund. `oldAnnualPence = newAnnualPence = policy.annualPremiumPence`.
  - The price line is the box's line from the Global Constraints.

- [ ] **Step 1: Write the failing tests** (`cancel-price.int.test.ts`, buy with `src/test/purchase.ts` and `boughtHomePolicy`):
  - "an annual car in cooling-off prices a full refund, ending today"
  - "an annual home after cooling-off prices the unused days for the day asked"
  - "a monthly car offers its month ends and refunds 0"
  - "a bundled home's cooling-off refund is its share of the shared payment"
  - "a monthly policy with an owed instalment is refused with the Manage payments copy, a voided one isn't"
  - "a cancellation is refused while a top-up is awaiting payment"
  - "while a cancellation is scheduled, every other change is refused" (insert the row as `scheduled`)
- [ ] **Step 2:** Run `vp test src/server/policy-changes`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `vp test src/server/policy-changes src/server/data`. Expected: PASS, including every 6.3b and 6.3c test.
- [ ] **Step 5:** Commit `feat(policy-changes): price a cancellation and refuse what can't be cancelled`.

---

### Task 4: Applying a cancellation and settling it in Stripe

**Files:**
- Create: `src/server/policy-changes/cancel.ts`
- Modify: `src/server/policy-changes/settle.ts`, `src/server/policy-changes/writes.ts` (the `confirm` branch), `src/server/email/templates.ts`, `src/server/email/registry.ts`, `src/server/data/policy-version-rows.ts`
- Test: `src/server/policy-changes/cancel.int.test.ts`, `src/server/email/templates.test.ts` (extend)

**Interfaces:**
- Produces in `cancel.ts`:
  - `cancelPolicy(tx: Tx, input: { stored: StoredPolicy; change: Extract<PolicyChangeRequest, { kind: "cancellation" }>; quote: CancellationQuote; changeId: string; actor: Actor | null; now: Date }): Promise<{ version: number; emailJobId: number }>`
  - It:
    - sets the status `cancelled` with `cancelled_at` as in the Global Constraints;
    - writes version n+1 with the cancellation part and unchanged money;
    - writes `policy.cancelled` audit;
    - queues `policy_cancelled`;
    - marks the row `applied`.
- Produces in `settle.ts`:
  - `settleCancellation(tx: Tx, changeId: string, stored: StoredPolicy, quote: CancellationQuote, deps: SettleDeps): Promise<void>`
    - **Refund:** reuse the refund loop with `amount = quote.refundPence`, keyed `policy-cancel-refund:{changeId}:{intent}`.
    - **Monthly, no other active or lapsed policy on the subscription:** `subscriptions.cancel(id, { prorate: false, invoice_now: false }, { idempotencyKey: "policy-cancel-sub:{changeId}" })`.
    - **Monthly bundle otherwise:** the 6.3c instalment move with a difference of minus this policy's yearly money with IPT, on a fresh active price.
- Produces in `writes.ts`: `confirm` for a cancellation:
  - **Cooling-off:** `cancelPolicy` + `settleCancellation` now, returning `{ status: "applied" }`.
  - **Otherwise:** the row goes to `scheduled` with `policy.cancellation_scheduled` audit and the `cancellation_scheduled` email, returning `{ status: "scheduled"; endsOn: string }` (a new variant of `ConfirmChangeResult`).
  - Both re-run Task 3's checks and re-quote first, as 6.3b's confirm does (`PRICE_CHANGED` if the refund moved).

- [ ] **Step 1: Write the failing tests** (`cancel.int.test.ts`, Stripe fake):
  - "a cooling-off confirm cancels at once: status, cancelled_at, version n+1 with the cancellation part, audit without names, one email"
  - "an annual cooling-off refund comes back newest payment first"
  - "a monthly policy alone: its subscription is cancelled with no proration"
  - "a monthly bundle with the car active: the instalments drop by the home's share on a new active price, and the car is untouched"
  - "after our own cancel, customer.subscription.deleted changes nothing and queues no email" (call the webhook handler)
  - "a later end day is scheduled: the policy stays active, no Stripe call, the scheduled email and audit"
  - "the same idempotency key confirms once"
  - `templates.test.ts`: the three emails' subjects and lines.
- [ ] **Step 2:** Run `vp test src/server/policy-changes src/server/email`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same run, then `vp test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(policy-changes): apply a cancellation and settle it in Stripe`.

---

### Task 5: The daily job and Keep my policy

**Files:**
- Modify: `src/server/policy-changes/cancel.ts`, `src/server/jobs/daily.ts`, `src/server/jobs/types.ts`, `src/server/jobs/handlers.ts`, `src/server/policy-changes/writes.ts`
- Test: `src/server/policy-changes/cancel-job.int.test.ts`, `src/server/jobs/daily.int.test.ts` (the order)

**Interfaces:**
- Produces:
  - `runScheduledCancellations(db: Db, now: Date, deps: JobDeps & { stripe?: StripeClient }): Promise<{ applied: number; withdrawn: number; failed: number }>`. Each due row (`scheduled`, `endsOn < todayIso(now)`) gets its own transaction:
    - **Policy no longer `active`, or already ended:** `withdrawn`, with `failureReason: "policy_moved_on"`.
    - **Otherwise:** re-quote and apply with `cancelPolicy` + `settleCancellation`.
    - Emails are sent after each commit.
  - `scheduledCancellationsHandler`, job type `"policies.scheduled_cancellations"`, in `DAILY_JOBS` right after `"payments.lapsed_cancellations"`. It throws when any failed.
  - `keepMyPolicy: DataWrite<{ status: "withdrawn" }>`, input `{ changeId }`, with an idempotency key. It moves a `scheduled` row to `withdrawn` and writes the `policy.cancellation_withdrawn` audit and the `cancellation_withdrawn` email. Any other row is a no-op that returns `withdrawn`.

- [ ] **Step 1: Write the failing tests:**
  - "the job applies a row whose end day has passed and leaves tomorrow's"
  - "the job run twice applies once"
  - "a policy that lapsed before the day: the row is withdrawn, no Stripe call"
  - "Keep my policy withdraws the row, emails, and changes can be priced again"
  - "the daily jobs run scheduled cancellations after lapsed cancellations"
- [ ] **Step 2:** Run `vp test src/server/policy-changes src/server/jobs`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(policy-changes): the scheduled-cancellations job and Keep my policy`.

---

### Task 6: The page and the dialog

**Files:**
- Create: `src/features/policy-changes/CancelPolicyDialog.tsx`
- Modify: `src/features/account/PolicyDetailPage.tsx`, `src/features/policy-changes/ChangeDialogs.tsx` (`OpenDialog`), `src/server/data/policies.ts`, `src/features/account/policy-detail.fixtures.ts`
- Test: `src/features/policy-changes/policy-changes.browser.test.tsx` (extend), `src/server/data/policies.int.test.ts` (extend)

**Interfaces:**
- Consumes: Task 3's `PriceChangeResult.cancellation`, Task 4's `{ status: "scheduled" }`, Task 5's `keepMyPolicy`.
- Produces:
  - `PolicyChanges` gains `cancellation: { changeId: string; endsOn: string } | null` and `owed: boolean`. `eligible` stays false while either is set.
  - `PolicyDetail.cancelledOn` becomes the London day of `cancelled_at − 1 ms`.
  - The page:
    - Both grids get the Cancel policy card. It shows the owed copy in the dialog when `owed`.
    - While a cancellation is scheduled, the grid becomes the scheduled line and the dates card shows Ends with Keep my policy.
- The dialog:
  - It prices on open, and again on a reason or date change, with the end day defaulting to today (annual) or the first of `endDays` (monthly).
  - Monthly shows a select of `endDays`. Cooling-off shows today, read-only.
  - "Cancel policy" stays disabled until a reason is chosen.

- [ ] **Step 1: Write the failing tests:**
  - Browser tests:
    - "car dialog shows the SORN warning, home the info box"
    - "Cancel policy is disabled until a reason is chosen"
    - "cooling-off fixes the date and shows the full-refund line"
    - "monthly offers only its month ends"
    - "the scheduled state shows Ends and Keep my policy, and hides the grid"
    - "an owed payment shows the Manage payments copy"
  - `policies.int.test.ts`:
    - "a scheduled cancellation makes the policy ineligible and is returned with its end day"
    - "cancelledOn is the last day of cover"
- [ ] **Step 2:** Run `vp test --project browser src/features/policy-changes` and `vp test src/server/data`. Expected: FAIL.
- [ ] **Step 3:** Implement with the existing `ChangeDialog`, `Select` and `Callout` components and the danger button variant (add `danger` to `Button` if it's missing, using the existing error token).
- [ ] **Step 4:** Same runs. Expected: PASS.
- [ ] **Step 5:** Commit `feat(account): the Cancel policy card, dialog and scheduled state`.

---

### Task 7: E2E and axe

**Files:** `e2e/policy-changes.spec.ts` (or a new `e2e/cancel-policy.spec.ts`), `e2e/db.ts` (the email guard gains `cancel`)

- [ ] **Step 1:** Write the tests, using `delivered+e2e-cancel-…` emails:
  - "an annual customer in cooling-off cancels and is refunded": buy annual → Cancel policy → choose a reason → the full-refund line → Cancel policy → toast "Your policy is cancelled. We've refunded £…" → the dates card says "Cancelled".
  - "a monthly customer schedules a cancellation, then keeps the policy": buy monthly → Cancel policy → the month-end default → Cancel policy → toast "Your policy will end on …" → Ends and Keep my policy → Keep my policy → toast "Your policy will carry on." → the grid is back.
  - axe on the dialog at 390, 768 and 1440px.
- [ ] **Step 2:** Once Damion has applied 0029 to `dev`, run them locally with `stripe listen` (30 s toast waits). Expected: PASS.
- [ ] **Step 3:** Commit `test(policy-changes): E2E for cancelling and keeping a policy, axe on the dialog`.

---

### Task 8: Done markers and the PR

- [ ] **Step 1:** Mark the spec "done (…; E2E passed on `dev`, {date}; Damion's manual check pending)" and add "Notes from the build". Mark the phase row 6.3d `done` and tick build-plan 6.3d.
- [ ] **Step 2:** Run `vp check`, `vp test` and `vp build`. Expected: PASS.
- [ ] **Step 3:** Commit `docs(account): 6.3d done markers and build notes`. Push, and open the PR into `staging` using `plan/git-workflow.md`'s template. State that migration 0029 must be applied to `dev` and `prod`, and that it isn't ready to merge until Damion's manual check is done.
