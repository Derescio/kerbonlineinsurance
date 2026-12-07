# 6.1c Existing customers quoting again Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in customer can't buy cover they already hold, can start a prefilled quote from My quotes or the overview, can tell their saved quotes apart, and a referred quote says plainly what happens next.

**Architecture:**
- **One rule:** held cover is decided in `src/server/data/held-cover-rows.ts`, a pure matcher plus a loader. Save, checkout, purchase and My quotes all call it.
- **Statuses:** the save functions gain `held` and `confirm_car`. `checkQuote` gains `ALREADY_COVERED`. `listMyQuotes` gains `covered`.
- **The journey:** it gains an optional `vehicle.registration`. `beginJourney` seeds `fromCustomer` for signed-in visitors.
- **UI:** the gate, My quotes, the overview and the referred screens change copy and states only.

**Tech Stack:** TanStack Start, Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, component), Playwright.

**Spec:** [01c-existing-customer-quotes.md](01c-existing-customer-quotes.md). No Figma brief (spec decision 20).

## Global Constraints

- **Held** means the customer's own policies with `status = 'active'` and `ends_on >= today` (London day, `todayIso`). A policy of another customer never counts.
- **Plates** compare through `normalisePlate` (`src/features/quote/plate.ts`). Postcodes compare with their spaces removed, upper case; address lines trimmed, case-insensitive.
- **Car model match:** same make, model, variant and year (`catalogue_variant_id` equal when both have one), under spec decision 1's three cases. A registration typed on the second-car step counts as a different car.
- **Copy (exact):**
  - Held at the gate: "You already have cover for this car ({ref})." / "You already have cover for this home ({ref})."
  - Second car: "You already insure a {year} {make} {model} {variant} ({ref}). Is this a different car? Enter its registration to carry on."
  - Checkout and purchase: `ALREADY_COVERED(product, ref)` = "You already have cover for this {car|home} ({ref})."
  - The refund reason's words: "You already had cover for this, so we’ve refunded you."
  - Referred headline "Your quote needs a quick review"; lead "Send it to us and we’ll check it, usually within a day. You’ll see the result in My quotes, and we’ll email you."; buttons "Send for review" / "Sign in to send for review" and "Change my answers".
- **Writing style:** UK English, sentence case, curly apostrophes in UI copy; dates "7 Dec" on cards.
- **Code layout:**
  - Server modules are imported inside server-function handlers. `src/features/**` components import no server module.
  - Only `src/server/data/` touches tables; in-transaction helpers go in `*-rows.ts`.
- **Commits:** stage files by name; every commit ends with the Opsed Solutions and Claude co-author trailers.
- **Browser tests:** don't run them, or the build, while `vp dev` is up. Run the whole component project together before pushing.

## Review Focus

1. **A quote saved before 6.1c, carried on in the tab.** The gate reuses its `saved` key, and the held check must still run. Pinned in Task 2 (`a reused saved quote is still checked`).
2. **The second Tesla.** The held car has no plate, and the customer types one. It must save, and later quotes for that plate must be refused. Pinned in Task 2 (`a confirmed plate saves; that plate again is held`) and Task 1 (`a confirmed registration against a held car without one is no match`).
3. **Cover bought in another tab during checkout.** `purchase()` after payment refuses and refunds with `already_covered`, and no policy is created. Pinned in Task 3 (`purchase after payment refunds already covered`).
4. **Ended, cancelled or lapsed policies** never block. Pinned in Task 1 (`only live policies count`).
5. **A reload mid-quote** keeps typed answers: prefill only seeds a new journey. Pinned in Task 6 (`a carried-on journey is left alone`).

---

### Task 1: The held-cover rule

**Files:**
- Create: `src/server/data/held-cover-rows.ts`, `src/server/data/held-cover-rows.test.ts` (unit, the matcher), `src/server/data/held-cover-rows.int.test.ts` (the loader)
- Modify: `src/server/data/permissions.int.test.ts` (add `./held-cover-rows.ts` to the exempt list, with a one-line reason)

**Interfaces:**
- Produces:
  ```ts
  export type HeldKind = "registration" | "model" | "address";
  export interface HeldMatch { kind: HeldKind; policyReference: string; product: "car" | "home"; label: string }
  export type CarFacts = { product: "car"; registration: string | null; catalogueVariantId: string | null;
    make: string; model: string; variant: string; year: number; registrationConfirmed?: boolean };
  export type HomeFacts = { product: "home"; addressLine1: string; postcode: string };
  export type ItemFacts = CarFacts | HomeFacts;
  export interface HeldItem { policyReference: string; facts: ItemFacts }
  /** Pure: spec decision 1, the first match wins (a definite match before a model match) */
  export function matchHeld(item: ItemFacts, held: readonly HeldItem[], at: "save" | "purchase"): HeldMatch | null;
  /** The customer's live car and home policies, as HeldItem */
  export async function heldItems(tx: Tx | Db, customerId: string, today: string): Promise<HeldItem[]>;
  /** Per item, in order */
  export async function heldCover(tx: Tx | Db, customerId: string, items: readonly ItemFacts[], today: string, at: "save" | "purchase"): Promise<(HeldMatch | null)[]>;
  ```
  - `label` is "2024 Tesla Model 3 RWD" for a car and the address line for a home. The gate's second-car copy uses it.

- [ ] **Step 1: Write the failing unit tests** (`held-cover-rows.test.ts`):
  - `same plate is a registration match` ("kr23-pzx" vs "KR23 PZX").
  - `different plates are two cars` (same model, both plated: null).
  - `no plate on the quote car, same model: model match at save and purchase`.
  - `plate on the quote car, none on the held car: model match at save, none at purchase`.
  - `a confirmed registration against a held car without one is no match` (`registrationConfirmed: true`, at save: null).
  - `catalogue ids differ: no model match`.
  - `home matches on address and postcode` ("  14 Alder Road " / "ls6 2ab" vs "14 alder road" / "LS62AB").
  - `a definite match wins over a model match` (two held cars).
- [ ] **Step 2:** `vp test src/server/data/held-cover-rows.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement `matchHeld`.
- [ ] **Step 4: Write the failing integration tests** (`held-cover-rows.int.test.ts`, with `boughtCarPolicy` / `boughtHomePolicy` from `src/test/bought-policy.ts`):
  - `reads the customer's live car and home`.
  - `only live policies count` (cancelled, lapsed, and `ends_on` yesterday are all left out).
  - `another customer's policy never counts`.
- [ ] **Step 5:** Implement `heldItems` (join `policies` to `vehicles` / `properties` by `quote_item_id`) and `heldCover`. `vp test src/server/data/held-cover-rows*` → PASS.
- [ ] **Step 6: Commit** `feat: one rule for cover a customer already holds, by plate, model or address`.

### Task 2: Saving refuses held cover, and the second-car registration

**Files:**
- Modify: `src/server/quote/save.ts`, `src/features/quote/journey-store.ts` (`vehicleSchema.registration?: string`, normalised), `src/features/rating/car-details.ts` (`registration: journey.vehicle?.registration ?? journey.vehicle?.demoPlate ?? null`), `src/features/quote/server.ts` (the save server fns pass the new statuses through, and accept `registrationConfirmed?: boolean`)
- Test: `src/server/quote/save.int.test.ts` (or the existing save suite), `src/features/rating/car-details.test.ts`

**Interfaces:**
- Consumes: `heldCover`, `ItemFacts` (Task 1).
- Produces:
  - `SaveCarResult` / `SaveHomeResult` gain `| { status: "held"; product: "car" | "home"; policyReference: string }`. `SaveCarResult` also gains `| { status: "confirm_car"; policyReference: string; car: string }`.
  - `SaveBundleResult` gains the same two, with `product`.
  - Save inputs gain `registrationConfirmed?: boolean` (true only from the second-car step).
  - **The check:** each save function builds `ItemFacts` from the checked journey and runs `heldCover(tx, customerId, facts, today, "save")` after the customer row is known and before `saveQuote`.
  - **When the user has no customer row yet,** nothing is held.
  - **A reused saved quote:** the gate's reuse path calls the save, so the check runs before the existing quote is returned.
  - **Order:** a registration or address match gives `held`; a model match gives `confirm_car`. In a bundle the first held item wins, car first.

- [ ] **Step 1: Write the failing tests:**
  - `a car held by plate gives held and writes nothing` (no `quotes` rows added).
  - `a car held by model gives confirm_car` (`car: "2021 Volkswagen Golf 1.0 TSI Life 5dr"`).
  - `a confirmed plate saves; that plate again is held`.
  - `a home at the held address gives held`.
  - `a bundle with the home held gives held for home`.
  - `a reused saved quote is still checked`: save, buy that policy, then save the same journey again, which gives `held`.
  - `car-details stores the typed registration before a demo plate`.
- [ ] **Step 2:** `vp test src/server/quote src/features/rating/car-details.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `vp test src/server/quote src/server/data src/features/rating src/features/quote/journey-store.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: saving a quote refuses cover the customer already holds, and asks a second identical car for its registration`.

### Task 3: Checkout and purchase refuse held cover

**Files:** Modify `src/features/quote/pay-copy.ts` (`ALREADY_COVERED`), `src/server/quote/purchase.ts` (`checkQuote`), `src/server/quote/fulfil.ts` (`REFUND_REASONS`). Tests in `src/server/quote/purchase.int.test.ts` and `checkout.int.test.ts` (or the existing suites).

**Interfaces:**
- Produces: `export function alreadyCovered(product: "car" | "home", reference: string): string` in `pay-copy.ts`. `checkQuote` calls `heldCover(tx, customer.id, facts of the items it would buy, today, "purchase")` after locking, and returns `{ ok: false, message: alreadyCovered(...) }` on any match. `REFUND_REASONS` matches it by prefix ("You already have cover for this"), with code `already_covered` and the words "You already had cover for this, so we’ve refunded you."

- [ ] **Step 1: Write the failing tests:**
  - `checkout refuses a quote whose car is now held, with no Stripe call` (the Stripe fake records no session).
  - `purchase after payment refunds already covered` (a refund row or the refund call, no policy, refund email reason `already_covered`).
  - `a quote car with a confirmed plate passes purchase against a held car with none`.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** `vp test src/server/quote` PASS.
- [ ] **Step 5: Commit** `fix: checkout and purchase refuse cover the customer already holds, refunding if it was bought meanwhile`.

**Checkpoint review 1** (Sonnet, Tasks 1–3: matching, transactions, refund path). Fix findings before Task 4.

### Task 4: My quotes: covered, dates, plates, Bought

**Files:** Modify `src/server/data/quotes.ts` (`listMyQuotes`), `src/features/quote/SavedQuotes.tsx`, `src/features/quote/quote.css`, `src/server/data/quotes.int.test.ts`, `src/features/quote/saved-quotes.browser.test.tsx`.

**Interfaces:**
- Produces:
  - `SavedQuoteState` gains `"covered"`.
  - `SavedQuoteCard` gains `savedOn: string` (ISO London day), `validUntilOn: string | null` (null for bought, covered and declined), and `covered: { policyReference: string } | null`.
  - `CarSummary` already carries `registration`; the bundle panel shows it.
  - **Order of states:** bought, covered, declined, review, expired, ready.
  - **Covered:** a `priced` or `referred` quote where `heldCover(…, "purchase")` matches any item.
  - **Lists:** bought cards are returned after all others, newest first within each group.

- [ ] **Step 1: Write the failing tests:**
  - Integration:
    - `an older copy of a bought bundle is covered` (Taurrean's case: buy one bundle, save a second identical one).
    - `cards carry saved and valid days`.
    - `bought quotes come last`.
  - Browser:
    - `covered card shows Already covered, the policy line, no price, and Go to my account`.
    - `each card shows Saved 7 Dec · valid until 6 Jan` (bought, covered and declined show "Saved 7 Dec" only).
    - `a bundle car panel shows its registration`.
    - `bought quotes sit under a Bought heading`.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** `vp test src/server/data/quotes.int.test.ts src/features/quote/saved-quotes.browser.test.tsx` PASS.
- [ ] **Step 5: Commit** `feat: My quotes marks cover already held, shows when each quote was saved and lasts, and keeps bought quotes apart`.

### Task 5: The gate's held message and second-car step

**Files:** Modify `src/features/quote/BuyGate.tsx` (and its CSS), `src/features/quote/buy.browser.test.tsx`.

**Interfaces:**
- Consumes: the `held` and `confirm_car` statuses (Task 2), `normalisePlate` and `plateError` (`plate.ts`).
- Produces: the gate renders `held` as the message plus "Go to my account" (`/account`) and "Change my answers" (the journey's first step).
  - It renders `confirm_car` as the spec's text, a "Registration" input, "Carry on" and "Change my answers".
  - **Carry on** writes `vehicle.registration` to the journey (`writeJourney`), then saves again with `registrationConfirmed: true`, rotating the idempotency key.
  - **A blank plate** shows `plateError`.

- [ ] **Step 1: Write the failing tests:**
  - `held shows the message and no way past`.
  - `confirm_car asks for the registration and saves again with it confirmed`.
  - `a blank registration says Enter your registration.`
  - `a bundle names the held item`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/quote/buy.browser.test.tsx` PASS.
- [ ] **Step 5: Commit** `feat: the gate says when cover is already held, and asks a second identical car for its registration`.

### Task 6: Starting a quote, prefilled

**Files:**
- Modify: `src/features/quote/journey-store.ts` (`beginJourney(product, postcode, now, storage, fromCustomer?)` seeds a **new** journey only; `startFresh(customer)` replaces both products' journeys, seeded); `src/features/quote/JourneyShell.tsx`, `DriverSteps.tsx`, `HomeSteps.tsx` (pass the signed-in customer to `beginJourney`); `src/routes/_quote/quote.car.tsx` and `quote.home.tsx` (loader adds `customer: FromCustomer & { postcode } | null` from `getMyAddProducts`'s `customer`, lazy-imported); `src/features/quote/SavedQuotes.tsx` ("Get a new quote"); `src/features/account/Overview.tsx` ("Get a quote" beside "My quotes")
- Test: `src/features/quote/journey-store.test.ts`, `saved-quotes.browser.test.tsx`, `src/features/account/overview.browser.test.tsx` (or its existing suite), `src/features/quote/about-you.browser.test.tsx` (or the existing About you suite)

**Interfaces:**
- Produces: `startFresh(customer: FromCustomer & { postcode: string }, storage?)`. Both buttons call it, then navigate to `/quote` with `search: { postcode }`. Both journeys get new `journeyId`s and `fromCustomer`.

- [ ] **Step 1: Write the failing tests:**
  - `beginJourney seeds fromCustomer on a new journey`.
  - `a carried-on journey is left alone`.
  - `startFresh replaces both journeys, seeded`.
  - `My quotes has Get a new quote beside the heading`.
  - `the overview has Get a quote beside My quotes, whatever is held`.
  - `About you is prefilled for a signed-in start`.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/quote src/features/account` PASS.
- [ ] **Step 5: Commit** `feat: existing customers start a quote from My quotes or the overview, with their details filled in`.

### Task 7: The referred screens, plainly

**Files:** Modify `src/features/quote/Outcomes.tsx` (`CarReferred`, `HomeReferred`), their browser tests.

- [ ] **Step 1: Write the failing tests:** `car referred shows the quick review headline, lead and buttons`; `home referred likewise`; `a guest sees Sign in to send for review`; `Change my answers goes to the first step`. Use the exact copy from Global Constraints.
- [ ] **Step 2–4:** FAIL → implement → `vp test src/features/quote` PASS; then the whole component project (~30 s), with no `vp dev` running.
- [ ] **Step 5: Commit** `feat: a referred quote says plainly what sending it does`.

**Checkpoint review 2** (Sonnet, Tasks 4–7: the customer's pages).

### Task 8: E2E, docs and done-markers

**Files:** Create `e2e/existing-customer-quotes.spec.ts`. Modify `e2e/db.ts` (an email prefix `existing`) and `e2e/quote-journey.ts` (if a helper is missing). Update the spec's Status and Notes from the build, `phase.md` 6.1c → done, and the `build-plan.md` box.

- [ ] **Step 1: Write the E2E:**
  - A customer buys a car with `buyCarPolicy` (no demo plate).
  - From the overview's "Get a quote", they start a car quote, see About you prefilled, and choose the same Golf.
  - At the gate: "Is this a different car?". They enter a registration and Carry on.
  - My quotes shows the new quote ready, with "Saved … · valid until …" and the registration.
  - Then a second "Get a new quote" for that registration gives the held message.
  - Run axe on the gate states and My quotes at 390, 768 and 1440.
- [ ] **Step 2:** Run it locally on `dev` with your own server port (check port 3000 first; `stripe listen` per the local recipe): `pnpm exec playwright test e2e/existing-customer-quotes.spec.ts` → PASS. `vp check`, and `vp test` by project → PASS. `vp build` → PASS.
- [ ] **Step 3:** Docs, as 6.11 did.
- [ ] **Step 4: Commit** `test: an existing customer quotes again without buying cover twice, and 6.1c marked done`.

**Final review:** one Sonnet reviewer over the whole branch, then the PR from `.github/pull_request_template.md`.
