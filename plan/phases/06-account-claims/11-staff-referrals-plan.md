# 6.11 Staff referral queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claims handlers and admins decide every waiting referred quote item (car, home, business, bundles included) at `/staff/referrals`: approve with a 0–100% loading or decline with a reason code, audited, and the customer's saved quote shows the result.

**Architecture:**
- **Pricing:** `priceQuote()` gains `loadingPercent` and `underwriterApproved` request fields; approval re-prices the item from its detail rows, rebuilt as of the save day, on its own rating version.
- **Data:** `src/server/data/referrals.ts` holds every staff referral read and the decide write; in-transaction helpers (rebuilding an item's rating rows, re-totalling a quote) go in `referral-rows.ts`. The decide write is one `defineWrite` transaction: lock, stale check, conflict check, re-price or decline, replace price rows, re-total, decision row, audit, and (once the quote's last item is decided) the bell and email job.
- **UI:** pages in `src/features/staff/referrals/`, server calls passed as props (6.8/6.10 pattern); the customer side changes `listMyQuotes` and `SavedQuotes.tsx`.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [11-staff-referrals.md](11-staff-referrals.md). **Brief:** [11-figma-brief.md](11-figma-brief.md). **Frames:** the spec's Figma table (`370:23620` to `370:28823`; nav icon shield-check).

## Global Constraints

- Every staff read and write refuses the staff member's own quotes (`assertNoConflict`; lists and counts filter `quotes.customer_id <> actor.customerId` only when the actor has a customer row; never `ne(col, null)`).
- A "referral" is an item whose outcome is `referred` now, or that has an `underwriting_decisions` row with outcome `referred` (it was referred and then decided). Renewal items (`renewal_of_policy_id` not null) never appear.
- `underwriting_decisions` is append-only; `quote_item_options` and `quote_item_factors` refuse UPDATE but allow DELETE (copied to `deleted_rows`).
- `updated_at` moves on every UPDATE (the 0002 trigger); compare times at millisecond precision.
- Customers never see a threshold or figure (5.4 decisions 3 and 14); staff do.
- Server modules are imported inside server-function handlers; `src/features/**` components import no server module.
- Only `src/server/data/` touches tables; helpers used inside another write's transaction go in `*-rows.ts`.
- Copy: UK English, sentence case, curly apostrophes in UI copy; times "4 Dec 2026, 14:02"; money "£1,490.00"; loading "+20%".
- `REFERRAL_DECIDED` = "This referral has already been decided. Reload to see it."
- `VALID_DAYS` (30) from `save-quote.ts`; the day is the London day (`todayIso`).
- Pages are `private, no-store`.
- Stage files by name; every commit ends with the Opsed Solutions and Claude co-author trailers.
- Don't run browser tests or the build while `vp dev` is up; run the whole browser project together before pushing.

## Review Focus

1. **Approval price equals referred price plus loading.** A referred car item saved on 1 Dec whose main driver turns a year older on 3 Dec, approved on 7 Dec at 0%, keeps exactly its stored premium. Pinned in Task 3 (`rebuilt rows re-price to the stored premium`) and Task 5 (`a birthday while waiting doesn't move the price`).
2. **Two handlers deciding one item at once:** exactly one decision row; the other gets `REFERRAL_DECIDED` and nothing is written. Pinned in Task 5 (`two handlers deciding at once`).
3. **Bundles:** approving one item of a two-item referral tells the customer nothing and keeps the quote `referred`; deciding the second sends one bell and one email; approve + approve gets the bundle discount; approve + decline drops it and the quote totals equal the approved item alone. Pinned in Task 5 (`bundle: …` tests).
4. **A referral waiting past 30 days:** the customer's card still reads "under review", not expired; approval gives a fresh 30 days and moves a past start date to the decision day. Pinned in Task 6 (`a waiting referral never shows expired`) and Task 5 (`approval after 30 days renews validity and start date`).
5. **A staff member who is also a customer** never sees their own referral in the queue, badge or page, and can't decide it. Pinned in Task 4 (`own referrals are left out of list and counts`) and Task 5 (`deciding your own referral is refused`).

---

### Task 1: Reason wording, audit actions, email templates

**Files:**
- Create: `src/features/rating/reason-copy.ts`, `src/features/rating/reason-copy.test.ts`
- Modify: `src/server/audit/actions.ts` (+ snapshot), `src/server/email/templates.ts`, `src/server/email/registry.ts`, `src/server/email/registry.test.ts`

**Interfaces:**
- Produces, in `reason-copy.ts`:
  - `REASON_COPY: Record<ReasonCode, { staff: string; customer: string }>`: every code. Staff lines name the rule ("Insurance group above the referral line"); customer lines are neutral and never carry a figure. Fixed lines from the spec: `high_vehicle_value` customer "The car’s value is above what we can cover online"; `past_claims` "The number of past claims is more than we can cover online"; `premium_above_max` "The price for this cover is above what we can offer online".
  - `staffReasonLine(code: ReasonCode, facts: ReasonFacts): string`: the figure and the line where the rule has one ("Insurance group 50, above the referral line of 40"), else `REASON_COPY[code].staff`. `ReasonFacts = { inputs: RatingInputs; params: (name: string) => number }`; which input and which parameter each rule reads is taken from `eligibility.ts`.
- Produces audit actions (entity `quote_item`): `referral.approved` "A staff member approved a referred quote item", `referral.declined` "A staff member declined a referred quote item".
- Produces email templates: `referral_approved` params `{ name, quoteReference, items: string, total: string, validUntil: string, url }` (subject "Your quote {quoteReference} is ready"); `referral_declined` params `{ name, quoteReference, items: string, url }` (subject "An update on your quote {quoteReference}"). `items` is one line per item ("Car · Porsche 911 · KR23 PZX: approved" / "Home · 5-bed detached · GU4: we can’t offer cover. The rebuild cost is above what we can cover online"). A quote where some items are approved uses `referral_approved` and lists the declined ones in `items`.

- [ ] **Step 1: Write the failing tests:** `every reason code has a staff and a customer line`; `no customer line contains a digit or £`; `staffReasonLine gives the figure for high_insurance_group` (group 50, param 40 → "Insurance group 50, above the referral line of 40"); `staffReasonLine falls back to the staff line`; in `registry.test.ts`: `referral_approved renders the total and valid-until`, `referral_declined renders each item's customer reason and no figure`.
- [ ] **Step 2:** `vp test src/features/rating/reason-copy.test.ts src/server/email src/server/audit` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS (update the actions snapshot).
- [ ] **Step 5: Commit** `feat: referral reasons in staff and customer words, the referral audit actions and emails`.

### Task 2: `priceQuote()` with a loading and an underwriter's approval

**Files:** Modify `src/features/rating/price-quote.ts`, `src/features/rating/price-quote.test.ts`.

**Interfaces:**
- Produces: `QuoteItemRequest` gains `loadingPercent?: number` (integer 0–100; throws outside it) and `underwriterApproved?: boolean`.
  - Loading: after `priceOptions`, every option's `annualPremiumPence` (and monthly, by the same rule `priceOptions` uses) is multiplied by `1 + loadingPercent / 100`, rounded once, then the minimum premium applied; a factor `{ factor: "underwriter_loading", inputValue: "+20%", multiplier: 1.2 }` is appended to `factors`. Add-on prices unchanged. `loadingPercent` 0 or absent adds no factor.
  - `underwriterApproved`: skips `eligibility()` and `premium_above_max`; `coverAreaEligibility` still declines.

- [ ] **Step 1: Write the failing tests:** `a loading multiplies every level's premium` (20% on a quoted car: each option = round(base × 1.2)); `the loading is listed as a factor`; `add-ons don't carry the loading`; `the minimum premium still applies after a loading`; `loading outside 0–100 throws`; `underwriterApproved quotes a referred risk` (a `high_insurance_group` car → outcome `quoted`); `underwriterApproved never lifts the cover-area decline`.
- [ ] **Step 2:** `vp test src/features/rating/price-quote.test.ts` → FAIL.
- [ ] **Step 3:** Implement in `draft()`.
- [ ] **Step 4:** `vp test src/features/rating` → PASS (calibration tests unchanged).
- [ ] **Step 5: Commit** `feat: priceQuote takes an underwriter's loading and approval`.

### Task 3: Rebuild a quote item's rating rows

**Files:**
- Create: `src/server/data/referral-rows.ts`, `src/server/data/referral-rows.int.test.ts`
- Modify: `src/server/policy-changes/inputs.ts` (add `BusinessRatingRows`, `businessInputsFromRows`), `src/server/data/policy-change-rows.ts` (its vehicle/driver/property queries move into a shared `itemDetailRows` in `referral-rows.ts`, and `loadPolicyForChange` calls it)

**Interfaces:**
- Produces, in `inputs.ts`: `interface BusinessRatingRows extends CommonRatingRows { postcode: string; business: { tradeClass: string; turnoverPence: number; employees: number } }`; `businessInputsFromRows(rows: BusinessRatingRows): BusinessInputs`.
- Produces, in `referral-rows.ts`:
  - `itemDetailRows(tx: Tx, quoteItemId: string, product: Product, common: CommonRatingRows & { postcode: string }): Promise<PolicyRatingRows | HomeRatingRows | BusinessRatingRows | null>`, the queries `loadPolicyForChange` runs today, keyed by quote item.
  - `itemRequest(tx: Tx, quoteItemId: string): Promise<{ request: QuoteItemRequest; savedOn: string } | null>`: loads the item (`product`, `rating_version_id`, selected option's `cover_level`, selected add-ons, voluntary excess, `created_at`), the quote's `postcode`, `itemDetailRows`, `getRatingTables(tx, ratingVersionId)`, and builds the request with `carInputsFromPolicy(rows, savedOn)` / `homeInputsFromPolicy` / `businessInputsFromRows`, where `savedOn = todayIso(item.createdAt)`.

- [ ] **Step 1: Write the failing tests** (factories: `makeCustomer`, a saved quote for car, home and business with one item referred, as `permissions.int.test.ts` builds `referralA`): `rebuilt rows re-price to the stored premium` (for each product: `priceQuote([{ ...request, underwriterApproved: true }])` gives the stored selected option's `annual_premium_pence` and the stored factors); `the cover level is the one saved` (an Essential referral rebuilds Essential); `policy changes still load` (the existing `policy-changes` integration suite passes unchanged).
- [ ] **Step 2:** `vp test src/server/data/referral-rows.int.test.ts` → FAIL.
- [ ] **Step 3:** Implement; move the queries without changing `loadPolicyForChange`'s result.
- [ ] **Step 4:** `vp test src/server/data src/server/policy-changes` → PASS.
- [ ] **Step 5: Commit** `refactor: rebuild a quote item's rating inputs from its detail rows, shared with policy changes`.

### Task 4: Staff referral reads and the queue index

**Files:**
- Create: `src/features/staff/referrals/types.ts`, `drizzle/0036_staff_referrals.sql` (via `vp run db:generate`, then rename)
- Modify: `src/server/db/schema/quotes.ts` (index `quote_items (outcome, created_at, id)`), `src/server/data/referrals.ts`, `src/server/data/referrals.int.test.ts` (create if absent), `src/server/data/permissions.int.test.ts`, `src/server/data/index.ts`

**Interfaces:**
- Produces, in `types.ts` (types and copy only):
  ```ts
  export const REFERRAL_DECIDED = "This referral has already been decided. Reload to see it.";
  export type ReferralStatusFilter = "waiting" | "approved" | "declined";
  export type ReferralProductFilter = "all" | "car" | "home" | "business";
  export interface ReferralCursor { at: string; id: string }
  export interface StaffPerson { name: string; code: string }
  export interface ReferralRow {
    quoteItemId: string; quoteReference: string; product: Product; riskLine: string;
    customerName: string; reasonCode: ReasonCode; staffReason: string;
    coverLevel: CoverLevel; pricePence: number; referredAt: Date; overThirtyDays: boolean;
    bundle: boolean;
    decision: { outcome: "quoted" | "declined"; loadingPercent: number | null;
                reasonCode: ReasonCode | null; by: StaffPerson; at: Date } | null;
  }
  export interface ReferralPage { rows: ReferralRow[]; next: ReferralCursor | null }
  export interface ReferralView {
    quoteItemId: string; quoteReference: string; product: Product; outcome: "referred" | "quoted" | "declined";
    reasonCode: ReasonCode; staffReason: string; referredAt: Date; startDate: string;
    customer: { name: string; email: string; mobile: string | null };
    risk: CarRisk | HomeRisk | BusinessRisk; // the detail rows as display fields
    price: { coverLevel: CoverLevel; premiumPence: number; addons: { addon: string; pricePence: number }[];
             iptPence: number; feePence: number; totalPence: number; ratingVersion: string };
    sibling: { product: Product; riskLine: string; outcome: "referred" | "quoted" | "declined" } | null;
    history: { outcome: string; reasonCode: ReasonCode | null; loadingPercent: number | null;
               by: StaffPerson | "rater"; note: string | null; at: Date }[];
  }
  ```
- Produces, in `referrals.ts` (replacing the 4.5 reads; keep the export names):
  - `staffListReferrals`: `defineRead("referrals.read", z.object({ status, product, after: cursor.optional() }))` → `ReferralPage`. 25 a page. Waiting: `outcome = 'referred'`, `created_at asc, id asc`. Approved/declined: items whose latest decision has `decided_by` not null and that outcome, newest decision first, cursor on the decision's `(created_at, id)`.
  - `staffReferralCount`: `defineRead("referrals.read", z.object({}))` → `{ waiting: number }`.
  - `staffGetReferral`: `defineRead("referrals.read", z.object({ reference: /^KRB-Q-\d{5}$/, product }))` → `ReferralView`; one transaction; `assertNoConflict`; `referral.viewed` at most once per person per item per 15 minutes (the `claims-staff.ts` query, entity `quote_item`).
  - `staffPreviewReferral`: `defineRead("referrals.decide", z.object({ quoteItemId: z.uuid(), loadingPercent: z.number().int().min(0).max(100) }))` → `{ totalPence: number; premiumPence: number }`, priced with `itemRequest` and the quote's re-total (Task 5's `retotal` in preview mode), writing nothing.

- [ ] **Step 1: Write the failing tests:** `waiting lists referred items oldest first, renewals left out`; `product filter`; `a bundle with two referred items is two rows, both tagged bundle`; `approved and declined list handler decisions newest first; the rater's own declines are left out`; `keyset paging with equal times` (60 items, same `created_at`, each once, then `next: null`); `own referrals are left out of list and counts`; `over thirty days flagged`; `the view has the risk, the price, the sibling and the history`; `opening twice in 15 minutes writes one referral.viewed`; `preview prices with the loading and writes nothing`; permission suite: customer refused all four; the preview needs `referrals.decide`.
- [ ] **Step 2:** `vp test src/server/data/referrals.int.test.ts` → FAIL.
- [ ] **Step 3:** Index + `vp run db:generate` (check the SQL is one `CREATE INDEX`); implement; update callers of the old reads (`grep staffListReferrals|staffGetReferral`).
- [ ] **Step 4:** `vp test src/server/data src/server/db` → PASS.
- [ ] **Step 5: Commit** `feat: the staff referral queue and referral reads, with keyset paging and a throttled view audit`.

### Task 5: Decide a referral

**Files:** Modify `src/server/data/referrals.ts`, `src/server/data/referral-rows.ts`, `scripts/seed/builders.ts`, the int test, the permission suite.

**Interfaces:**
- Produces, in `referral-rows.ts`: `retotal(tx: Tx, quoteId: string, today: string, opts?: { preview?: { quoteItemId: string; priced: PricedItem } }): Promise<QuoteTotals & { status: string; bundlePolicyId: string | null }>`: `quoteTotals()` over the quote's quoted items from their stored selected options and selected add-ons (plus the previewed item), with `singleItemRate` = that item's rating version's `bundle_discount_rate` when exactly one item is quoted and `earningPolicy(tx, customerId, product, today)` (`multi-policy-rows.ts`, as `pricedForCustomer` in `src/server/quote/save.ts` calls it) finds one; `status` from `quoteStatus()`.
- Produces, in `referrals.ts`: `staffDecideReferral`: `defineWrite(z.discriminatedUnion("decision", [ { decision: "approve", loadingPercent: z.number().int().min(0).max(100), note }, { decision: "decline", reasonCode: z.enum(reasonCodes), note } ] each with quoteItemId: z.uuid(); note: z.string().trim().max(500).optional()), { idempotent: { action: "referral.decide" } })`; needs `referrals.decide`; `requireFresh(actor)` first.
  - Lock the item `for update`; not referred → `rejected(REFERRAL_DECIDED)`; `assertNoConflict` on the quote's customer.
  - **Approve:** `itemRequest` → `priceQuote([{ ...request, loadingPercent, underwriterApproved: true }])`; clear `selected_option_id`; delete the item's options and factors; insert the re-run's (the `quote-rows.ts` row builders); item `outcome 'quoted'`, `reason_code null`, `selected_option_id` = new option at the saved cover level; `start_date = max(start_date, today)`.
  - **Decline:** item `outcome 'declined'`, `reason_code`, `selected_option_id null`; its add-ons `selected = false`.
  - Both: `retotal` → update the quote's totals, `status`, `bundle_policy_id`, and on approve `valid_until = now + VALID_DAYS`; insert the decision row (`decided_by` actor, `loading_percent` on approve, `note`); audit `referral.approved {loadingPercent, totalPence}` / `referral.declined {reasonCode}`; if no item on the quote is still `referred`: `notify()` ("Your quote has been reviewed"; "Good news: we can offer you cover." when any item is quoted, else "Sorry, we can't offer cover this time."; link `/quote/retrieve`) and `insertJob` for `referral_approved` or `referral_declined` (key `referral-decided:{quoteId}`).
  - Returns `{ quoteItemId, outcome: "quoted" | "declined", totalPence: number | null }`.
- Modify `scripts/seed/builders.ts` `decideReferrals`: the notification link becomes `/quote/retrieve`.

- [ ] **Step 1: Write the failing tests:**
  - `approve re-prices with the loading, replaces the price rows and re-totals` (20%: the new option's premium = round(stored × 1.2); old option ids gone and in `deleted_rows`; the factor present; quote `priced`, totals reconcile; `valid_until` ≈ now + 30 days; one decision row with `loading_percent` 20; one `referral.approved` audit; one bell, one `email.send` job).
  - `a birthday while waiting doesn't move the price` (main driver's birthday between save and approval; 0% approval keeps the stored premium).
  - `approval after 30 days renews validity and start date`.
  - `decline sets the code, unselects add-ons and the quote is declined`.
  - `bundle: the first decision tells nobody`; `bundle: approve and approve gets the discount`; `bundle: approve and decline drops it`; `bundle: one bell and one email after the last decision`.
  - `a business item approves from its rebuilt inputs`.
  - `multi-policy saving applies when the customer holds the other product at approval`.
  - `two handlers deciding at once` (`Promise.all`, two keys → one ok, one `REFERRAL_DECIDED`, one decision row).
  - `replays answer once` (same key twice → one decision).
  - `deciding your own referral is refused`; `a not-fresh session is refused` (`SESSION_NOT_FRESH`, nothing written); `a customer is refused`; `loading 101 is refused` (VALIDATION on `loadingPercent`).
- [ ] **Step 2:** `vp test src/server/data/referrals.int.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `vp test src/server/data scripts/seed` → PASS.
- [ ] **Step 5: Commit** `feat: approve a referral with a loading or decline it, re-priced, re-totalled, audited, and the customer told once`.

**Checkpoint review 1** (one Sonnet reviewer over Tasks 1–5: pricing, the transaction, row replacement, bundles and refusals). Fix findings before Task 6.

### Task 6: The customer's saved quotes

**Files:** Modify `src/server/data/quotes.ts`, `src/server/data/quotes.int.test.ts` (or the saved-quotes suite), `src/features/quote/SavedQuotes.tsx`, `src/features/quote/saved-quotes.browser.test.tsx`, its fixtures.

**Interfaces:**
- Produces: `SavedQuoteState` gains `"declined"`. `stateOf(quote, now, { handlerDeclined: boolean })`, order: bought → declined (`status = 'declined'` and a handler decided it) → review (`status = 'referred'`, regardless of `valid_until`) → expired → ready. `LISTED` adds `declined`, filtered in SQL to quotes with a handler decision. Business-only quotes are left out of the list.
- `SavedQuoteCard` gains `history: { referredOn: string; reviewedOn: string; outcome: "approved" | "declined" } | null` and, per item, `declinedReason: string | null` (`REASON_COPY[code].customer` when that item was handler-declined).

- [ ] **Step 1: Write the failing tests:** integration: `a waiting referral never shows expired`; `a handler-declined quote is listed as declined, a rater-declined one isn't`; `history comes from the item and the handler decision`; `a bundle with one declined item is ready with the declined item's reason`; `business quotes aren't listed`. Browser: `declined card shows the badge, the reason and no action`; `reviewed cards show the history line`; `a half-declined bundle lists the declined item under the ready card`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/server/data src/features/quote` PASS.
- [ ] **Step 5: Commit** `feat: a decided referral shows on the customer's saved quotes, declined ones kept with a reason`.

### Task 7: Referrals in the console nav

**Files:** Modify `src/features/staff/types.ts` (`nav.referrals: { waiting: number } | null`), `src/features/staff/StaffConsole.tsx` (Referrals after Claims, `shield-check` icon, badge), `src/server/data/review-moderation.ts` (`getStaffConsole` fills it from `staffReferralCount` when `referrals.read`), `src/features/staff/console.fixtures.ts`, `src/features/staff/staff-console.browser.test.tsx`.

- [ ] **Step 1: Write the failing tests:** `a handler's nav is Claims then Referrals`; `admin nav order is Claims, Referrals, Reviews, Staff, Audit log`; `the Referrals badge shows waiting referrals`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/staff` PASS.
- [ ] **Step 5: Commit** `feat: Referrals in the staff console nav, with its waiting count`.

### Task 8: The queue page

**Files:**
- Create in `src/features/staff/referrals/`: `ReferralQueue.tsx`, `NoReferralAccess.tsx`, `search.ts` (`status` default `waiting`, `product` default `all`), `referrals-console.css`, `referrals.fixtures.ts`, `referral-queue.browser.test.tsx`; route `src/routes/_staff/staff/referrals.index.tsx` (loader: page; 30 s `use-live-refresh`)
- Modify: `src/features/staff/server.ts` (GET `staffListReferralsFn`, `staffGetReferralFn`, `staffPreviewReferralFn`; POST `staffDecideReferralFn`; each `noStore()` and lazy-importing `referrals`), `src/features/staff/referrals/types.ts` (`ReferralActions`: `loadMore`, `preview`, `decide`)
- Run `vp run generate-routes` and re-append the Register block to `routeTree.gen.ts`.

- [ ] **Step 1: Write the failing tests** (brief frames 1–5, 16): `status tabs with the waiting count`; `rows show the reference and item, risk, customer, staff reason, cover and price, referred time and age, Bundle tag`; `Over 30 days chip`; `decided rows show outcome, loading or code, who and when`; `Show more referrals appends`; `empty and no-match states with Clear filters`; `no-access card`; at 390px `rows become cards and filters fold behind Filters (n)`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/staff/referrals/referral-queue.browser.test.tsx` PASS.
- [ ] **Step 5: Commit** `feat: the staff referral queue with status and product filters`.

### Task 9: The referral page and dialogs

**Files:**
- Create in `src/features/staff/referrals/`: `ReferralPage.tsx`, `RiskCard.tsx` (car + drivers, home, business), `PriceCard.tsx`, `HistoryCard.tsx`, `ApproveDialog.tsx`, `DeclineDialog.tsx`, `use-referral-write.ts` (idempotency key per open dialog; `REFERRAL_DECIDED` → inline alert with Reload; `SESSION_NOT_FRESH` → 6.8b's `ConfirmDialog`, then the same write with the same key), `referral-page.browser.test.tsx`; route `src/routes/_staff/staff/referrals.$reference.$product.tsx`.
- Reuse: 6.10's header, card and dialog styles; `REASON_COPY` for the decline preview line.

- [ ] **Step 1: Write the failing tests** (brief frames 6–15): `waiting shows Approve and Decline`; `car shows the car and drivers, home the property, business the business`; `a bundle item shows the sibling card and its line`; `approved shows the loading line and no actions`; `declined shows the code as Internal`; `approve dialog previews the new price as the loading changes` (debounced `preview`; button "Approve at £2,751.84"); `loading 101 shows Enter a whole number from 0 to 100`; `decline dialog preselects the item's code and shows the customer's line`; `REFERRAL_DECIDED shows the reload alert`; `not fresh opens Confirm it's you and retries`; `toasts: KRB-Q-10412 approved at £2,751.84., KRB-Q-10377 declined.`; focus and Escape in each dialog.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/staff` PASS; then the whole browser project together (~30 s) with no `vp dev` running.
- [ ] **Step 5: Commit** `feat: the staff referral page with approve-with-loading and decline`.

**Checkpoint review 2** (Sonnet, Tasks 6–9: the customer's cards and the staff pages).

### Task 10: E2E, docs and done-markers

**Files:**
- Create: `e2e/staff-referrals.spec.ts`
- Modify: `e2e/db.ts` (only if a helper is missing; reuse `makeStaffAdmin`, `deactivateStaff`), `.github/workflows/e2e.yml` (run the new spec), the spec's Status and "Notes from the build", `phase.md` 6.11 row → done and a 6.11b row for referred policy changes, `build-plan.md` 6.11 box and a 6.11b line.

- [ ] **Step 1: Write the E2E** (the staff recipe: fresh account → `makeStaffAdmin` → 2FA set-up → act → `deactivateStaff`): a customer gets a car quote whose car trips `high_insurance_group` in rating v1 (pick the car from `calibration.ts`'s referred example) and saves it; "Continue a saved quote" shows "We need to check a couple of things…"; the staff member opens `/staff/referrals`, finds it under Waiting, approves at 20% (Confirm it's you on the way), sees the toast; the customer reloads saved quotes, sees the ready card at the loaded price with the history line, continues and buys it with the Stripe test card (the 5.6b local recipe). axe on the queue, the page and each dialog at 390, 768, 1440.
- [ ] **Step 2:** Run locally on `dev` against your own server's port (check port 3000 first; `stripe listen` per the local recipe): `vp exec playwright test e2e/staff-referrals.spec.ts` → PASS. `vp check`, `vp test` (all projects) → PASS.
- [ ] **Step 3:** Docs: spec Status "done (E2E passed locally on `dev`, {date}; preview to check)", "Notes from the build", Figma node IDs, phase row and build-plan box, the 6.11b row.
- [ ] **Step 4: Commit** `test: the referral journey from quote to handler to purchase, and 6.11 marked done`.

**Final review:** one Sonnet reviewer over the whole branch before the PR, then the PR from `.github/pull_request_template.md` (Slice, Done when, Preview, Checks).
