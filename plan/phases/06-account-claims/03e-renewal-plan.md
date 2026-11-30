# 6.3e Renewal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 30 days before a car or home policy ends, Kerb prices next year (on 2027 rates from 1 Jan 2027), and the customer can review it, change the mileage or opt out. Three days before the new year starts, Kerb charges the saved card (annual) or starts a new subscription (monthly) and writes a new policy linked by `renewal_of_policy_id`. If that fails, the customer gets Pay to renew.

**Architecture:**
- **The renewal quote:** a renewal is a `renewal_offered` quote, written by `saveQuote` from the policy's own rows, with each item linked to the policy it renews (`quote_items.renewal_of_policy_id`).
- **The daily job `policies.renewals`** offers, charges and expires renewals.
- **`purchaseRenewal`** shares `purchase`'s write steps (moved into `writePurchase`) and writes the new policy.
- **Rating versions are chosen by date** (`versionInForce`), so a `scheduled` 2027 version sits beside the active 2026 one.
- **`asOf`** on the daily cron route, carried in each job's payload, makes any day testable outside production.

**Tech Stack:** TanStack Start (server functions), Drizzle + Postgres (drizzle-kit migrations), Stripe (`src/test/stripe-fake.ts` in tests), Vitest (`vp test`: unit, `*.int.test.ts`, `*.browser.test.tsx`), Playwright (`e2e/`).

**Spec:** [03e-renewal.md](03e-renewal.md). Figma: 06 Dialog – Review renewal `183:4336`; 01 Policy overview `183:3507` (the Review renewal card, a refresh icon).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.3e-renewal`, made from `staging`.
- Stage files by name, never a folder. Run `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- Don't run browser tests or `vp build` while `vp dev` is running.
- Migration 0030 and `pnpm db:reference` are never run against `dev` from this branch. Damion runs them. The E2E then runs locally with `stripe listen` + `vp dev`.
- Migration 0030's unique index is preceded by a dedupe, though the new column starts empty (the unique-index rule).

**Dates** (all London ISO days, `todayIso`):
- `startsOn = dayAfter(old.endsOn)`.
- `offerFrom = endsOn − 29`: priced on any run where `today ≥ offerFrom` and `today ≤ endsOn`. That makes the window 30 days, `ends_on` included.
- `paymentDay = startsOn − 3`.
- `validUntil` = the London midnight after `endsOn` (`londonMidnight(dayAfter(endsOn))` from `cancel.ts`).
- The `asOf` `now` is `YYYY-MM-DDT03:00:00Z`.

**Money:**
- Prices come from `priceQuote` on the version `versionInForce(product, startsOn)`.
- A bundle is priced as one two-item `priceQuote`, as `saveBundleQuoteFor` does.
- The "This year" box is the policy's current price: `currentYearPence` (6.3b), shown monthly or annually by plan.
- "From" is the renewal quote's total for the item: its share in a bundle, split as 6.3d decision 8 splits it.

**Rates:**
- `src/server/reference/rating/car-v2.ts`: `effectiveFrom: "2027-01-01"`, base rate ×1.06, `priceChangeReason: "repair costs have risen"`.
- `home-v3.ts`: from `home-v2`, `effectiveFrom: "2027-01-01"`, base ×1.04, `priceChangeReason: "rebuilding costs have risen"`.
- Everything else is copied.

**Copy, verbatim:**
- **Card:** "Review renewal" / "Next year’s price and auto-renew", icon `refresh`, placed just before Cancel policy on both products.
- **Dialog,** titled "Review renewal":
  - The boxes: "This year" and "From {d MMM yyyy}". Each value is `£x.xx/mo` (monthly) or `£x.xx/yr` (annual).
  - The reason line:
    - "Your price went up by {diff} because {reason}." / "Your price went down by {diff} because {reason}." / "Your price stays the same."
    - With no single reason, the sentence ends after `{diff}` with a full stop.
    - Then " Your no-claims discount grows to {n} years." when it grew.
  - Before pricing: "We’ll send next year’s price on {d MMM yyyy}."
  - Mileage: "Estimated miles next year", suffix "miles", with the journey's bounds and messages.
  - Radios:
    - "Renew automatically" with hint "We’ll take {amount} on {d MMM yyyy}" (priced) or "We’ll email you 30 days before" (not yet priced).
    - "Don’t renew" with hint "Your cover ends on {d MMM yyyy}".
  - Buttons: "Back" and "Save".
- **Reasons, by factor:** `driver_age` "the main driver is a year older"; `annual_mileage` "you’ve told us you’ll drive fewer miles" (down) / "you’ve told us you’ll drive more miles" (up); `no_claims_years` "your no-claims discount has grown"; a version change uses the version's `priceChangeReason`, or "our prices have changed".
- **Dates card:**
  - Renewal bought: label "Renewed", value "Starts {d MMM yyyy}".
  - Pay to renew: label "Ends", warning tone, value `{endsOn}`, button "Pay to renew", sub-line "We couldn’t take your renewal payment."
- **Overview row** while renewed but not started: date "Renewed: starts {d MMM yyyy}".
- **New policy page:** the line "Renewal of {KRB-…}", linking to the old policy.
- **Documents on an ended policy:** "Policy schedule · Expired {d MMM yyyy}".
- **Toasts:** "Your renewal is saved." / "You won’t be renewed. Your cover ends on {d MMM yyyy}."
- **Emails:**
  - `renewal_offered`: subject "Your renewal price for {thing}". The body has both prices, the reason, "We’ll take {amount} on {day}. Check your details are still right, and change anything in your account before then." Opted out: "You’ve chosen not to renew, so your cover ends on {day}."
  - `renewal_confirmed`: "Your cover continues from {day}".
  - `renewal_payment_needed`: "We couldn’t take your renewal payment".
  - `{thing}` is the plate, or the first line of the address.

**Audit** (entity `policy`, pence, no names):
- `policy.renewal_offered` `{ renewalQuoteReference, pricePence, previousPence, ratingVersion }`
- `policy.renewal_updated` `{ before: { autoRenew, annualMileage? }, after: {…} }`
- `policy.renewed`, on both policies: new `{ renewalOf, plan, amountPence }`, old `{ renewedBy }`
- `policy.renewal_lapsed` `{ why: "opted_out" | "unpaid" }`

**Out of 6.3e:** changing plan, cover or details inside the dialog, retrying a failed charge, staff overrides, and Figma frames for the extra states.

## Review Focus

1. **The job twice, late or partway:** a policy already offered isn't offered again (the unique `renewal_of_policy_id`). A charge uses the renewal quote's id as the Stripe idempotency key, so a rerun after a crash between charge and commit finds Stripe's existing PaymentIntent or subscription and finishes the purchase, rather than charging twice. Pin it: a test runs the charge, throws before the commit, and runs again. One Stripe charge, one policy.
2. **New quotes on the day the 2027 version arrives:** on 31 Dec a new quote prices on v1/v2. On 1 Jan, after `db:reference` re-syncs, it prices on 2027. If the script hasn't run yet, `versionInForce` still picks 2027 by date. Neither day may throw "no active version".
3. **A renewal quote leaking into the quote journey:** `listMyQuotes`, `getQuoteForPayment`, `startCheckout` and `housekeeping.expired_rows` must ignore or refuse `renewal_offered`, and housekeeping must never delete one. Each gets a test.
4. **Opting out after the charge, or paying after expiry:** "Don’t renew" after `paymentDay` is refused (the renewal is bought; cancel the new policy instead). A Pay to renew Checkout completed after `validUntil` is refunded through `fulfil`'s refund path with the reason `quote_expired`.
5. **Bundles split by opt-out:** car opts out, home renews. The renewal quote has one item, no bundle discount, and the job's single-item price matches what `saveHomeQuoteFor` would give.

---

### Task 0: Branch, docs commit and push

**Files:** [03e-renewal.md](03e-renewal.md), this plan, [phase.md](phase.md) (6.3e row: link the spec).

- [ ] **Step 1:** On `slice/6.3e-renewal`, commit `docs(account): 6.3e renewal spec and plan`. Push with `-u`.

---

### Task 1: Values, migration 0030 and audit actions

**Files:**
- Modify:
  - `src/server/db/schema/values.ts`: `quoteStatuses` += `"renewal_offered"`, `ratingVersionStatuses` += `"scheduled"`
  - `src/server/db/schema/quotes.ts`: `quoteItems.renewalOfPolicyId`, unique, with a composite FK `(renewal_of_policy_id, product)` → `policies (id, product)`. Add `unique("policies_id_product_unique").on(t.id, t.product)` to `policies`. The customer is checked through the quote in `offerRenewal`.
  - `src/server/db/schema/underwriting.ts`: `ratingVersions.priceChangeReason: text()`
  - `src/server/audit/actions.ts` and its snapshot: the four actions
  - `src/server/db/data-contract.ts`: the new columns
  - Every `switch` or `Record` over `quoteStatuses`, `ratingVersionStatuses` or `JobType`
- Create: `drizzle/0030_renewal.sql` (`vp run db:generate`; add the dedupe statement before the unique index by hand)
- Test: `src/server/db/constraints.int.test.ts` (extend)

- [ ] **Step 1: Failing tests:**
  - "quotes accept renewal_offered, rating versions accept scheduled"
  - "a policy is renewed by at most one quote item"
  - "a quote item can't renew a policy of another product"
- [ ] **Step 2:** `vp test src/server/db`. Expected: FAIL.
- [ ] **Step 3:** Implement. Read the generated SQL: two check changes, two columns, one unique constraint on policies, one unique index plus FK on `quote_items`, and nothing else.
- [ ] **Step 4:** `vp check && vp test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(renewal): renewal_offered quotes, scheduled rating versions and migration 0030`.

---

### Task 2: Rating versions by date, and the 2027 rates

**Files:**
- Modify:
  - `src/server/data/reference.ts`:
    - `upsertReferenceData` inserts a version with `effectiveFrom > today` as `scheduled`, without retiring the active one.
    - A new `syncRatingStatuses(tx, today)` runs at the end of every upsert. It makes the in-force version `active`, earlier ones `retired`, later ones `scheduled`, and sets each `effectiveTo` to the next version's `effectiveFrom`.
    - `getActiveRatingVersion` and `getActiveRatingTables` call `versionInForce(db, product, todayIso())`.
  - `src/server/reference/rating/types.ts`: `priceChangeReason: z.string().optional()`
  - The index of rating sources
- Create: `src/server/reference/rating/car-v2.ts` and `home-v3.ts` (Global Constraints, Rates)
- Test: `src/server/data/reference.int.test.ts` (or the existing reference test file)

**Interfaces:**
- Produces: `versionInForce(db: Db | Tx, product: Product, onDay: string): Promise<{ id: string; version: number; priceChangeReason: string | null } | null>`. It picks the non-`draft` version with `effectiveFrom ≤ onDay < coalesce(effectiveTo, ∞)`, the latest `effectiveFrom` first.

- [ ] **Step 1: Failing tests:**
  - "upserting car v2 effective 2027-01-01 on 2026-11-29 leaves v1 active and v2 scheduled, with v1.effectiveTo 2027-01-01"
  - "syncRatingStatuses on 2027-01-01 makes v2 active and v1 retired"
  - "versionInForce('car', '2026-12-31') is v1; ('car', '2027-01-01') is v2, whatever the statuses say"
  - "a new quote today still prices on v1" (`saveCarQuoteFor`, existing fixture)
  - "running the upsert twice is unchanged"
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Find the base-rate parameter in `car-v1.ts` and `home-v2.ts`, and multiply only that.
- [ ] **Step 4:** `vp check && vp test`. Expected: PASS, including the existing quote and calibration tests unchanged.
- [ ] **Step 5:** Commit `feat(rating): choose rating versions by date; 2027 car and home rates`.
- [ ] **Step 6: Checkpoint review** (Sonnet reviewer): this changes live quoting. Check Review Focus 2.

---

### Task 3: The `asOf` test date

**Files:**
- Modify:
  - `src/routes/api/cron/daily.ts`
  - `src/server/jobs/daily.ts`: `queueDailyJobs(db, now, asOf?: string)` puts `{ asOf }` in each payload
  - Each daily handler in `src/server/jobs/handlers.ts` and `daily.ts`: `now = asOfNow(job.payload) ?? now`
  - `src/server/env.ts`: an `isProduction()` read of `VERCEL_ENV`, if one isn't there already
- Create: `src/server/jobs/as-of.ts`
- Test: `src/server/jobs/as-of.test.ts`, `src/routes/api/cron/-cron.int.test.ts` (extend)

**Interfaces:**
- Produces:
  - `parseAsOf(url: URL, production: boolean): string | null`. It's null in production (with a `console.warn`) or when the value is absent or not an ISO day.
  - `asOfNow(payload: unknown): Date | null` gives `${asOf}T03:00:00Z`.

- [ ] **Step 1: Failing tests:**
  - "asOf is ignored in production"
  - "a malformed asOf is ignored"
  - "GET /api/cron/daily?asOf=2027-02-11 queues jobs keyed 2027-02-11 and runs them with now 2027-02-11T03:00:00Z"
  - "a retried daily job uses its payload's asOf, not the runner's clock"
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. `dayKey` uses the asOf `now`.
- [ ] **Step 4:** `vp test src/server/jobs src/routes/api/cron`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(jobs): an asOf day for the daily jobs outside production`.

---

### Task 4: Renewal maths (pure)

**Files:** Create `src/server/renewals/renewal.ts`, `src/server/renewals/renewal.test.ts`.

**Interfaces:**
- Produces:
  - `renewalDays(endsOn: string): { offerFrom: string; paymentDay: string; startsOn: string }`
  - `renewalStage(endsOn: string, today: string): "early" | "offer" | "charge" | "ended"`. The ranges are `< offerFrom`, `< paymentDay`, `≤ endsOn` and after.
  - `nextYearRows<T extends StoredPolicy>(stored: T, opts: { annualMileage?: number }): T`. The main driver's `noClaimsYears` + 1 unless `stored.hasClaim`. A car's mileage comes from `opts`.
  - `reasonLine(input: { plan: "annual" | "monthly"; beforePence: number; afterPence: number; factorsBefore: Record<string, number>; factorsAfter: Record<string, number>; versionChanged: boolean; priceChangeReason: string | null; noClaimsYears: number | null }): string`. `diff` is per month or per year by plan, formatted by `formatPounds`, with under £1 as "{n}p" (Figma's "90p"). The biggest mover is the factor with the largest `|after/before − 1|`, at least 0.5%. A version change counts as the ratio of the whole-price change not explained by the factors.

- [ ] **Step 1: Failing tests:**
  - `renewalDays("2027-03-13")` → `{ offerFrom: "2027-02-12", paymentDay: "2027-03-11", startsOn: "2027-03-14" }`
  - `renewalStage` at 2027-02-11 (`early`), 2027-02-12 (`offer`), 2027-03-11 (`charge`), 2027-03-13 (`charge`), 2027-03-14 (`ended`)
  - "no-claims grows by one, and not with a claim"
  - "mileage is overridden only for car"
  - `reasonLine`:
    - a 90p monthly rise from a version change with "repair costs have risen" → "Your price went up by 90p because repair costs have risen. Your no-claims discount grows to 6 years."
    - an annual fall led by `driver_age` → "…went down by £12.40 because the main driver is a year older."
    - equal → "Your price stays the same."
- [ ] **Step 2:** `vp test src/server/renewals`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(renewal): renewal days, next year's rows and the reason line`.

---

### Task 5: Offering, updating and expiring a renewal

**Files:**
- Create:
  - `src/server/renewals/offer.ts`
  - `src/server/data/renewal-rows.ts`: reads and locks; `storedToSaveItem(stored)` maps `StoredPolicy` to `saveQuote`'s `SaveItem`
  - `src/server/renewals/offer.int.test.ts`
- Modify:
  - `src/server/email/templates.ts` and `registry.ts`: `renewal_offered`
  - `src/server/data/quotes.ts` (`listMyQuotes` excludes `renewal_offered`)
  - `src/server/data/job-rows.ts` (housekeeping skips them)
  - `src/server/quote/checkout.ts` (refuses them: `NOT_BUYABLE`)

**Interfaces:**
- Consumes: `versionInForce` (Task 2), `renewalDays` / `nextYearRows` / `reasonLine` (Task 4), `loadPolicyForChange`, `saveQuote`, `priceQuote`.
- Produces:
  - `offerRenewal(tx: Tx, policyId: string, now: Date): Promise<{ status: "offered"; quoteId: string; jobId: number } | { status: "skipped"; why: string }>`
    - It renews the policy and, when it's in a bundle with a live sibling that also has `autoRenew` and no scheduled cancellation, the sibling too, on one quote.
    - It's skipped when the policy has a scheduled cancellation, isn't `active`, has an owed instalment, or is already on a renewal item.
    - It sets the quote to `renewal_offered`, `paymentPlan` to the old plan, and `validUntil` as in Global Constraints. It links each item, writes audit and queues the email.
  - `repriceRenewal(tx: Tx, quoteId: string, now: Date, opts?: { annualMileage?: number }): Promise<void>`: deletes and rewrites the quote's items from the current policy rows (keeping the renewal mileage unless overridden), with the same quote id and reference.
  - `expireRenewal(tx: Tx, quoteId: string, why: "opted_out" | "unpaid" | "cancelled", now: Date): Promise<void>`. It sets the quote `expired` and writes `policy.renewal_lapsed`, except for `cancelled`.
  - `renewalFor(tx: Tx, policyId: string): Promise<RenewalRow | null>`, with `interface RenewalRow { quoteId: string; reference: string; status: string; itemId: string; product: "car" | "home"; plan: "annual" | "monthly"; annualPence: number; monthlyPence: number | null; annualMileage: number | null; reason: string; startsOn: string; paymentDay: string }`

- [ ] **Step 1: Failing tests** (`offer.int.test.ts`):
  - "offers a car renewal 30 days out: the quote is renewal_offered with copied vehicle, drivers, add-ons, three options and factors, linked to the policy, plus audit and the email"
  - "doesn't offer twice"
  - "skips a scheduled cancellation, a lapsed policy and an owed instalment"
  - "a bundle renews as one quote with its discount; with the car opted out, only the home, with no discount"
  - "a renewal starting 2027-01-01 or later prices on car v2"
  - "repriceRenewal with mileage 4000 rewrites only the renewal item"
  - "repriceRenewal after a 6.3b driver add keeps the renewal mileage"
  - Review Focus 3: "listMyQuotes hides it, startCheckout refuses it, and housekeeping keeps it"
- [ ] **Step 2:** `vp test src/server/renewals src/server/quote src/server/data`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(renewal): price next year 30 days out as a renewal quote`.

---

### Task 6: Saving the card, and the Stripe fake

**Files:**
- Modify:
  - `src/server/payments/checkout-params.ts`: annual `payment_intent_data.setup_future_usage: "off_session"`
  - `src/server/policy-changes/settle.ts` (`startTopUp`, annual only)
  - `src/test/stripe-fake.ts`: add `paymentIntents.create`, `paymentMethods.list`, `subscriptions.create` and `invoices.retrieve`, with a way to make the next `paymentIntents.create` decline or need authentication
- Test: `src/server/payments/checkout-params.test.ts`, the settle top-up test

- [ ] **Step 1: Failing tests:**
  - "annual checkout saves the card off-session; monthly doesn't set it"
  - "an annual top-up saves the card"
- [ ] **Step 2–4:** Run (FAIL), implement, then run (PASS).
- [ ] **Step 5:** Commit `feat(payments): save the card on annual checkout and top-ups`.

---

### Task 7: Charging and buying the renewal

**Files:**
- Create: `src/server/renewals/charge.ts`, `src/server/renewals/purchase-renewal.ts`, `src/server/renewals/purchase.int.test.ts`
- Modify:
  - `src/server/quote/purchase.ts`: move steps 3–6b into an exported `writePurchase`, used by `purchase` unchanged
  - `src/server/email/templates.ts` and `registry.ts`: `renewal_confirmed` and `renewal_payment_needed`

**Interfaces:**
- Consumes: `renewalFor` and `expireRenewal` (Task 5), the Stripe fake (Task 6).
- Produces:
  - `writePurchase(tx, { customer, quote, items, plan, startsOn, card, stripe, now, consentAt, renewalOf?: Map<string /*quoteItemId*/, string /*old policyId*/> }): Promise<{ bought: { id: string; reference: string }[]; endsOn: string; amountPence: number; monthlyPence: number }>`
  - `chargeRenewal(quoteId: string, deps: { stripe: StripeClient; now: Date }): Promise<{ status: "paid"; card: { brand: string; last4: string }; stripe: PurchaseInput["stripe"] } | { status: "needs_payment"; why: "no_card" | "declined" | "authentication" }>`
    - **Annual:** `paymentMethods.list({ customer, type: "card" })`, newest first, then `paymentIntents.create({ off_session: true, confirm: true, … }, { idempotencyKey: \`renewal:${quoteId}\` })`.
    - **Monthly:** `subscriptions.create` on the old subscription's `default_payment_method`, with a fresh price, `payment_behavior: "error_if_incomplete"` and idempotency key `renewal-sub:${quoteId}`. If the first invoice isn't paid, cancel it. Then set `cancel_at` as `fulfil` does.
  - `purchaseRenewal(tx: Tx, input: { quoteId: string; paid: Extract<Awaited<ReturnType<typeof chargeRenewal>>, { status: "paid" }>; consentAt: Date; now: Date }): Promise<{ status: "renewed"; policyIds: string[]; jobId: number } | { status: "refused"; message: string }>`
    - It locks the customer and quote, and checks `renewal_offered` and `now < validUntil`.
    - It checks each old policy is `active` with no scheduled cancellation.
    - Then it calls `writePurchase` with `renewalOf`, sets `renewal_of_policy_id`, writes `policy.renewed` on both, and queues `renewal_confirmed`.
  - `consentAt`: the latest `policy.renewal_updated` with `after.autoRenew = true`, otherwise the `renewal_offered` email's `jobs.created_at`.

- [ ] **Step 1: Failing tests:**
  - "annual: charges the newest card off-session and buys the renewal: new policy, renewal_of_policy_id, payments, version 1, audit on both, email; the old policy's rows unchanged"
  - "monthly: a new subscription on the old card, 12 rows, cancel_at set, old subscription untouched"
  - "no card → needs_payment no_card; a decline → declined; authentication required → authentication, with the subscription cancelled"
  - Review Focus 1: "a crash after the charge and a rerun → one Stripe call result reused, one policy"
  - "refuses after validUntil, and when the old policy now has a scheduled cancellation"
  - "a failed instalment on the new subscription lapses only the new policy"
  - "purchase is unchanged" (the existing purchase tests pass untouched)
- [ ] **Step 2–4:** Run (FAIL), implement, then run (PASS).
- [ ] **Step 5:** Commit `feat(renewal): take the renewal payment and write next year's policy`.
- [ ] **Step 6: Checkpoint review** (Sonnet reviewer): money and Stripe idempotency.

---

### Task 8: The daily job, and changes during the window

**Files:**
- Create: `src/server/renewals/run.ts`, `src/server/renewals/run.int.test.ts`
- Modify:
  - `src/server/jobs/types.ts`, `daily.ts` (`DAILY_JOBS`, after `policies.scheduled_cancellations`), `handlers.ts`, `daily.int.test.ts`
  - `src/server/policy-changes/apply.ts`: after an applied change, `repriceRenewal` if one is offered
  - `src/server/policy-changes/cancel.ts`: `scheduleCancellation` calls `expireRenewal(…, "cancelled")`

**Interfaces:**
- Produces: `runRenewals(db: Db, now: Date, deps: { stripe: StripeClient; jobs?: JobDeps }): Promise<{ offered: number; renewed: number; needsPayment: number; expired: number; failed: number }>`. Each policy or quote is in its own transaction, and a failure is counted and logged with `logSafeError`. It runs three steps:
  1. **Offer:** live policies at stage `offer` or `charge` with no renewal item.
  2. **Charge:** `renewal_offered` quotes at stage `charge` whose old policies have `autoRenew`, and that have no `renewal_payment_needed` email yet. The charge runs outside a transaction, then `purchaseRenewal` runs in one. On `needs_payment`, it queues `renewal_payment_needed` once.
  3. **Expire:** quotes past `validUntil`. The why is `opted_out` if auto-renew is off, else `unpaid`.

- [ ] **Step 1: Failing tests:**
  - "on its own day the job offers, then charges on paymentDay, then the old policy ends and the new one starts"
  - "opted out: offered, never charged, expired with opted_out after endsOn"
  - "needs payment emails once across two runs, and expires unpaid"
  - "one policy's failure doesn't stop the rest"
  - "a 6.3b change in the window re-prices the renewal"
  - "scheduling a cancellation expires the renewal; withdrawing it lets the next run offer again"
  - "the job is in DAILY_JOBS after policies.scheduled_cancellations"
- [ ] **Step 2–4:** Run (FAIL), implement, then run (PASS).
- [ ] **Step 5:** Commit `feat(renewal): the daily renewals job`.

---

### Task 9: Server functions and Pay to renew

**Files:**
- Create: `src/server/renewals/writes.ts`, `src/server/renewals/checkout.ts`, `src/server/renewals/writes.int.test.ts`
- Modify:
  - `src/server/data/policies.ts`: `PolicyDetail` gains `renewal` and `renewalOf`; `PolicyChanges` gains `renewal`; `listMyPolicies` hides an ended policy that has been renewed, and gives a renewed-but-not-started one its `renewedStartsOn`
  - `src/server/payments/webhook-handlers.ts`: `checkout.session.completed` and `.expired` route on `metadata.renewal_quote_id`
  - `src/routes/` (the Pay to renew return route, next to the top-up's)

**Interfaces:**
- Produces:
  - `type PolicyRenewal = { stage: "early"; offerFrom: string; autoRenew: boolean; endsOn: string } | { stage: "offered"; autoRenew: boolean; thisYear: { pence: number; per: "mo" | "yr" }; next: { pence: number; per: "mo" | "yr"; from: string }; reason: string; paymentDay: string; annualMileage: number | null; endsOn: string } | { stage: "needs_payment"; endsOn: string } | { stage: "renewed"; startsOn: string; reference: string } | null`. It's null when the card is hidden (spec decision 7).
  - `saveMyRenewal({ reference: string; autoRenew: boolean; annualMileage?: number }): Promise<{ status: "saved"; renewal: PolicyRenewal } | { status: "refused"; message: string }>`. It sets `policies.auto_renew` and calls `repriceRenewal` when the mileage changed. It writes `policy.renewal_updated`, and refuses after `paymentDay`.
  - `payMyRenewal({ reference }): Promise<{ clientSecret: string } | { status: "refused"; message: string }>`. It uses `startRenewalCheckout`: the 5.6b embedded Checkout, plan as the quote's, annual saving the card, with metadata `renewal_quote_id`.
  - `completeRenewalCheckout(sessionId, deps)`: read what was paid as `fulfil` does, then `purchaseRenewal` with `consentAt` = now. On a refusal, refund with `fulfil`'s refund reasons.
- [ ] **Step 1: Failing tests:**
  - "save switches auto-renew off, then on, with audit each time"
  - "save with mileage re-prices"
  - "refused after paymentDay and for someone else's policy"
  - "Pay to renew completes into a renewed policy"
  - Review Focus 4: "completion after validUntil refunds"
  - "the overview hides the renewed old policy and shows the new one"
- [ ] **Step 2–4:** Run (FAIL), implement, then run (PASS).
- [ ] **Step 5:** Commit `feat(renewal): save a renewal choice, and Pay to renew`.

---

### Task 10: The card, the dialog and the page

**Files:**
- Create: `src/features/policy-changes/ReviewRenewalDialog.tsx`
- Modify:
  - `src/features/account/PolicyDetailPage.tsx` (the card in both grids; `DatesStat` gains Renewed and Pay to renew; the "Renewal of" line; documents)
  - `src/features/account/documents.ts` (the expired label), `overview-model.ts` (`rowStatus`'s renewed date)
  - `src/features/policy-changes/ChangeDialogs.tsx`
  - The fixtures
- Test: `src/features/policy-changes/policy-changes.browser.test.tsx`, `src/features/account/policy-detail.browser.test.tsx`, `src/features/account/overview.test.ts`

- [ ] **Step 1: Failing tests:**
  - "the card sits before Cancel policy on car and home, and is hidden while a cancellation is scheduled"
  - "the offered dialog shows both boxes, the reason, mileage for car only, and the radios' hints"
  - "the early dialog shows the send date and no mileage"
  - "Save sends autoRenew and mileage; the toast copy"
  - "the dates card says Renewed / Starts {day}, or Ends with Pay to renew"
  - "an ended policy's schedule says Expired"
  - "the new policy links Renewal of KRB-…"
- [ ] **Step 2–4:** Run with `vp dev` stopped (FAIL), implement, then run (PASS).
- [ ] **Step 5:** Commit `feat: review your renewal from your policy page`.

---

### Task 11: E2E, then the final check

**Files:** Create `e2e/renewal.spec.ts`.

- [ ] **Step 1:** Write the spec. Buy an annual car (the `buy-policy.ts` helper). Read its `ends_on` from the page. Call `/api/cron/daily?asOf={endsOn − 29}` with the cron secret. Open Review renewal: both boxes appear. Set mileage to 4000: the price updates. Save. Call `asOf={endsOn − 2}`. The overview shows the new policy, and the old page says Renewed. Run axe on the dialog at 390, 768 and 1440px.
- [ ] **Step 2:** Run it locally against `dev` once Damion has applied 0030 and `db:reference`, with `stripe listen` + `vp dev` (the memory recipe). Expected: PASS.
- [ ] **Step 3:** `vp check && vp test && vp build`. Expected: PASS.
- [ ] **Step 4:** Commit `test(e2e): renew a policy using the asOf date`.
- [ ] **Step 5: Final review** (Sonnet reviewer, whole branch), then open the PR as `plan/git-workflow.md` says, with the done-markers.
