# 6.1c Existing customers quoting again

**Status:** done (E2E passed locally on `dev`, 7 Dec 2026; preview to check). Approved by Damion, 7 Dec 2026 (after the second-car rule was explained: a plate typed on the second-car step counts as a different car).
**Phase:** 06-account-claims

## Goal

A signed-in customer who already holds cover can start another quote easily, with their details filled in. They can't buy cover they already hold. Their saved quotes are easy to tell apart. A referred quote says plainly what happens next.

**Why:** Damion's preview check of 6.11 (7 Dec 2026) found these problems while quoting as Taurrean Allen, who holds car and home:
- **Duplicate cover could be sold.** "My quotes" offered a second, "Ready to buy" copy of the Tesla + home bundle Taurrean had already bought (KRB-Q-34527 beside the bought KRB-Q-46488). Buying it would have created duplicate policies, because nothing checks for cover already held.
- **The cards were hard to tell apart.** Two identical bundles differed only by a badge and a reference.
- **There was no way back into a quote.** "Get a quote" shows only on empty screens, and "Add car/home insurance" only for a product they don't hold, so Taurrean had to type `/quote`.
- **Nothing was prefilled.** A quote started that way asked for name, date of birth and address again. Only 6.1b's "Add …" fills them in.
- **The referred screen was unclear.** It read as a dead end: "We need to check a couple of things…", with "Send this for review" and "Check your answers" side by side.

## Scope

- **In:** car and home, single quotes and bundles; the quote save, the checkout and purchase, "My quotes", the account overview, the quote start, and the car and home referred screens.
- **Out:** business (no journey). Policy changes (6.3b): a changed policy is the same cover. Renewals (6.3e): they don't run the purchase checks this adds. Staff tools (see decision 21).

## Approaches

- **Check held cover when saving and again when buying, and mark older quotes** (chosen, Damion, 7 Dec 2026).
  - Saving stops it before the customer can pay.
  - Buying catches quotes saved earlier, and cover bought after the quote was saved.
  - "My quotes" shows the result for quotes already saved (Taurrean's KRB-Q-34527).
  - *At purchase only:* rejected. The customer would fill in a whole quote and reach payment before being told.
  - *At save only:* rejected. It misses quotes already saved, and cover bought later.
- **Refuse, don't warn** (Damion, 7 Dec 2026). We know they hold it, so there's nothing to confirm.
- **How a car matches** (option 1, Damion, 7 Dec 2026). A registration if we have one, otherwise the same make, model, variant and year.
  - Most cars have no registration: the journey stores one only when a demo plate found the car (`journey.vehicle.demoPlate`). The Tesla and the AMG have none.
  - *Ask everyone for a registration:* rejected. It adds a required field to every car quote, and the plates are fictional.
  - *Registration only:* rejected. It wouldn't have stopped the Tesla duplicate.
- **A second identical car** (option 2, Damion, 7 Dec 2026). A registration match is the same car, so it's refused. A match on the model alone asks "Is this a different car? Enter its registration to carry on."
  - With a registration entered, the quote saves with it, and from then on the car is told apart by its plate.
  - Without one, nothing saves.
  - This bends "refuse, don't warn" only where we can't tell. The block is there to stop mistakes, not fraud.
  - *Refuse and say "contact us":* rejected. A real second identical car would be stuck.
- **The referred screen** (option 3, Damion, 7 Dec 2026). Keep the button and make the page plain.
  - *Send automatically:* rejected. "Change my answers" afterwards would leave a stray referral in the staff queue and need a withdraw step.
  - *A pop-up:* rejected. It repeats what the page says and adds a click.

## What exists already

- **Saving** (`src/server/quote/save.ts`):
  - `saveCarQuoteFor` and `saveHomeQuoteFor` return `saved`, `invalid` or `declined`. `saveBundleQuoteFor` also returns `mismatch` and `not_quoted`.
  - They run behind the gate (`BuyGate.tsx`), which doesn't save again while the tab's journey still carries a `saved` key that matches.
  - `carDetailsFromJourney` (`src/features/rating/car-details.ts`) stores `registration: journey.vehicle.demoPlate ?? null`.
- **Buying:** `checkQuote` (`src/server/quote/purchase.ts`, around line 80) locks the user, customer and quote. It refuses a closing account, and a bought, expired or unpriced quote, then picks the items with a selected tier. It runs twice:
  - in `startCheckout` (`checkout.ts`), **before** Stripe takes anything;
  - in `purchase()`, which runs only from `fulfil.ts` **after** Stripe has taken the payment. A refusal there refunds the payment, with a reason from `REFUND_REASONS` (`fulfil.ts`) and a refund email.
- **The journey's car** (`journey-store.ts`, `vehicleSchema`): `catalogueVariantId`, `make`, `model`, `year`, `variant`, `fuelType`, `doors`, and an optional `demoPlate`. There's no other registration. `normalisePlate` (`plate.ts`) makes two spellings of a plate compare equal.
- **Held cover:**
  - A policy's car is the `vehicles` row of its `quote_item_id`, and its home is the `properties` row.
  - `status = 'active'` with `ends_on >= today` is live cover. `earningPolicy` (`multi-policy-rows.ts`) reads it that way.
  - A home's own address is `properties.address_line1` + `postcode`.
  - A 6.3b car change updates the `vehicles` row in place, so reads see the current car.
- **My quotes** (`listMyQuotes` in `quotes.ts`, `SavedQuotes.tsx`): states `ready`, `review`, `bought`, `expired` and `declined` (6.11), newest first, with a `history` line on reviewed quotes. A bundle's car panel shows make, model and variant, but not the registration.
- **Prefill** (6.1b): `startFromAccount(product, customer)` in `journey-store.ts` **replaces** that product's journey with one seeded with `fromCustomer`. About you and the home's property step read it. The Overview's "Add …" calls it with the `AccountCustomer` from `getMyAddProducts` (`multi-policy.ts`).
- **The quote start** (`/quote`, `QuoteStart.tsx`) asks for the product and postcode, then goes to `/quote/car` or `/quote/home`.
  - There, `JourneyShell`'s mount effect calls `beginJourney`. It **carries on** the journey already in the tab (changing only its postcode), or starts a new one, and never looks at the session.
  - A bundle's second leg starts the same way from `DriverSteps` / `HomeSteps`.
  - About you prefers `fromCustomer`, then the other leg's answers (`prefillAbout`, `bundle.ts`).
- **The referred screens:** `CarReferred` and `HomeReferred` in `Outcomes.tsx`.

## Decisions

### Cover already held

1. **What counts as held:** an active policy of the customer's (`status = 'active'`, `ends_on >= today`, London day) whose item matches.
   - **Home:** the same `address_line1` and postcode, trimmed and case-insensitive, with the postcode's spaces removed.
   - **Car, by registration:** both have one and `normalisePlate` makes them equal. That's a **definite** match.
   - **Car, by model:** the make, model, variant and year are equal (`catalogue_variant_id` equal when both have one), and no registration settles it. It counts as follows (my call, from the builder check: option 2 means a plate the customer gives us separates the cars):
     - **The quote's car has no registration:** a model match, at save and at purchase.
     - **The quote's car has a registration and the held car has none:** a model match **at save only**. The exception is a registration entered on the second-car step (decision 4), which is the customer telling us it's a different car. At purchase it passes, because it was asked at save, or the quote predates 6.1c.
     - **Both have registrations:** never a model match. Equal is a registration match; different is two cars.
   - **The rule lives in one place:** `src/server/data/held-cover-rows.ts`. `heldCover(tx, customerId, items, today, at: "save" | "purchase")` returns, per item, `{ kind: "registration" | "model" | "address", policyReference }` or null. Saving, checkout, purchase and My quotes share it.
2. **At save:** each save function runs `heldCover(…, "save")` before writing, even when the gate would reuse a saved quote (my call: otherwise a quote saved before 6.1c and carried on in the tab would skip it).
   - **A definite match** (registration or address) returns the new status `{ status: "held", product, policyReference }`. Nothing is saved.
   - **A model match** returns `{ status: "confirm_car", policyReference, car: "2024 Tesla Model 3 RWD" }`. Nothing is saved.
   - **A bundle** is refused if either item is held. The status names the item, and nothing is saved.
3. **The gate's held message** (`BuyGate.tsx`): "You already have cover for this car (KRB-755706)." (or "…for this home…"). Below it, "Go to my account" (primary) and "Change my answers" (back to the journey's first step). There's no way past it.
4. **The gate's second-car step,** for `confirm_car`:
   - The text reads "You already insure a 2024 Tesla Model 3 RWD (KRB-755706). Is this a different car? Enter its registration to carry on."
   - A registration field goes below it (5.2's plate box rules, with `plateError` when blank), with "Carry on" and "Change my answers".
   - "Carry on" writes the plate to the journey as `vehicle.registration` (new optional field, normalised), then saves again. The save is told the registration was confirmed, and `carDetailsFromJourney` stores `journey.vehicle.registration ?? journey.vehicle.demoPlate ?? null`.
   - The save then compares: a plate equal to the held car's gives `held`; anything else is a different car and saves (decision 1).
   - The stored `vehicles.registration` is that plate, so the next quote for that car matches by registration. No new column is needed, since purchase's rule in decision 1 lets it through.
5. **At checkout and purchase:** `checkQuote` runs `heldCover(…, "purchase")` over the items it would buy, after the quote is locked. A match refuses with a new message, `ALREADY_COVERED`: "You already have cover for this {car|home} ({reference})."
   - **Before payment** (`startCheckout`): nothing is charged. The pay page shows it as it shows the other refusals, followed by "We haven't taken a payment."
   - **After payment** (`purchase()` from `fulfil.ts`), for cover bought in another tab during checkout: the existing refund path runs. `REFUND_REASONS` gains `already_covered`, with the words "You already had cover for this, so we've refunded you." (my call).
6. **On My quotes:** a new state, **`covered`**, for a quote still `priced` (or `referred`) where `heldCover(…, "purchase")` matches any of its items today.
   - Order: bought, then covered, then declined, then review, then expired, then ready.
   - The card has a neutral "Already covered" badge and the line "You already have cover for this (KRB-755706)." It has no price or Continue, but has a "Go to my account" link.
   - The quote stays saved. Nothing is deleted or changed.

### Cards you can tell apart

7. **Every card** gains a quiet line: "Saved 7 Dec · valid until 6 Jan". On bought, covered and declined cards it reads "Saved 7 Dec" only.
8. **A bundle's car panel** shows the registration when there is one ("Tesla Model 3 · KR23 PZX"), as single car cards already do.
9. **Bought quotes** move under a **"Bought"** heading below everything else, newest first, with their policy references. They aren't dropped, because the card carries the references. Live quotes stay on top in today's order.

### Starting a quote

10. **On "My quotes":** a "Get a new quote" button (secondary) beside the heading, always shown. The empty state keeps its own "Get a quote".
11. **On the account overview:** a "Get a quote" button (secondary) beside "My quotes" in the policies section header, whatever the customer holds.
12. **Both buttons go to `/quote`,** which still asks for the product, with the postcode filled from the customer's address (editable).
    - They **start fresh** (my call, as 6.1b's "Add …" does): both product journeys in the tab are replaced with new ones seeded from the account.
    - That way an old quote's answers, and its `saved` key, don't carry on.

### Prefill

13. **Any quote a signed-in customer starts** gets `journey.fromCustomer`, built from the same `AccountCustomer` fields as 6.1b (name, date of birth, address and postcode).
    - **When:** whenever `beginJourney` creates a new journey, not when it carries one on, and the visitor has a customer row.
    - **Covers:** a typed `/quote` and a bundle's second leg (my call: both legs are seeded alike, so `samePerson` sees one person and there's no `mismatch`).
    - **Left alone:** a journey carried on in the tab, so a reload keeps what was typed. The buttons in decisions 10 and 11 start fresh instead.
    - **Guests** start empty, as today.
    - **The customer read** is lazy-imported, so shared components import no server module.
14. **The fields stay editable.** If the customer changes their name or address on the quote, the quote uses that. Their account is unchanged (6.1b's rule).

### The referred screen

15. **Car and home, option 3:**
    - **Headline:** "Your quote needs a quick review" (overline unchanged).
    - **Lead:** "Send it to us and we'll check it, usually within a day. You'll see the result in My quotes, and we'll email you."
    - **"What happens next?"** stays, as it is.
    - **Buttons:** **"Send for review"** (primary; "Sign in to send for review" for a guest) and **"Change my answers"** (secondary, today's "Check your answers").
    - The "Under review" badge and "Continue with home only" are unchanged.

### Tests

16. **Unit:** `heldCover`'s matching:
    - registration equal or different;
    - a model match with and without a registration on each side, at save and at purchase;
    - a confirmed registration against a held car with none;
    - the home address and postcode normalised;
    - an ended, cancelled or lapsed policy not counting.
17. **Integration:**
    - Saving a car held by registration gives `held`, with nothing written.
    - A model match gives `confirm_car`. A confirmed different registration then saves with it; the same registration gives `held`.
    - A home at the held address gives `held`.
    - A bundle with one held item gives `held` for that item.
    - A gate reuse of a saved quote is checked.
    - `startCheckout` refuses a quote whose car is now held, with no Stripe call.
    - `purchase()` after payment refuses and refunds with `already_covered`.
    - `listMyQuotes` shows `covered` for Taurrean's case, and the Bought section's order.
    - Prefill: a signed-in `beginJourney` seeds `fromCustomer`, and a carried-on journey is left alone.
18. **Browser:**
    - The gate's held message and second-car step.
    - The covered card, the saved and valid line, the bundle car panel's registration, and the Bought section.
    - The "Get a new quote" and "Get a quote" buttons start fresh.
    - About you prefilled.
    - The referred screen's copy and buttons.
19. **E2E** (`e2e/existing-customer-quotes.spec.ts`): a customer buys a car (the 6.10 helper). From the overview's "Get a quote" they start another, prefilled, for the same car, and the gate asks whether it's a different car. They enter a registration, the quote saves, and My quotes shows it ready with "Saved … · valid until …".

### Figma

20. **No new Figma brief** (my call). The changes are new states on existing frames: the gate, "My quotes", the overview's header and the referred screen's copy. They're built from existing components and checked on the preview. Damion can ask for frames first.

### Known gap

21. **Referrals already in 6.11's queue for cover the customer has since bought** stay listed (my call: staff tools are out of scope).
    - From 6.1c a referral for held cover can't be saved, because "Send for review" saves.
    - If a handler approves an older one, the card shows "Already covered" and buying is refused.
    - 6.11b's row gets a note to hide these from the queue.

## Left to the builder

- **Where `heldCover` reads held items:** a join from `policies` to `vehicles` or `properties` by `quote_item_id`, for the customer's live policies.
- **The saved and valid line:** whether it uses 6.10's `dates.ts` formatters or a small local one.
- **The overview on a phone:** exactly where "Get a quote" sits in the header row.

## Notes from the build

- **Where the code is:**
  - The rule: `src/server/data/held-cover-rows.ts` (`matchHeld`, pure; `heldItems` and `heldCover`, the loader). It's exempt from the permissions suite, as the other `*-rows.ts` helpers are.
  - Saving: `src/server/quote/save.ts` (`held` and `confirm_car`, `registrationConfirmed`, `reuseQuoteId`); `ownQuote` in `src/server/data/save-quote.ts`. Buying: `checkQuote` in `purchase.ts`, `alreadyCovered()` in `pay-copy.ts`, the `already_covered` refund reason in `fulfil.ts`.
  - My quotes: `listMyQuotes` in `src/server/data/quotes.ts`, `SavedQuotes.tsx`. The gate: `BuyGate.tsx` (`HeldMessage`, `SecondCar`). Starting: `beginJourney`'s seed, `startFresh` and `seedFromAccount` in `journey-store.ts`; `getQuoteCustomerFn` in the car and home route loaders.
  - Tests: `held-cover-rows.test.ts` and `.int.test.ts`, `held-save.int.test.ts`, the checkout and fulfil suites, `e2e/existing-customer-quotes.spec.ts` (the Golf bought, then quoted again: "different car?", KR23PZX saved and bought, then that plate refused).
- **Changed from the spec, or settled while building:**
  - **The gate's reuse now asks the server.** Before, a matching saved key went straight to pay without a call. Now the gate sends `reuseQuoteId`; the save runs the held check, then returns that quote with nothing written, if it's still the customer's live quote for the same products (checkpoint review 1). A reused journey is checked again, so an answer that has since turned invalid is reopened rather than sent to pay.
  - **A typed plate must look like one:** 2 to 8 letters and digits once normalised (`typedPlate`). Anything else is neither stored nor taken as a different car, and the box shows "Enter your registration." (checkpoint review 1).
  - In a bundle, a definite match (plate or address) is shown before a model match, then car before home.
  - The pay page shows "We haven’t taken a payment." under an "already covered" refusal (decision 5 had no task).
  - The gate keeps the heading "Your car insurance" for the held and second-car states, and shows no "Your cover is waiting" price beside them. The registration box takes focus when the step appears and after every failed Carry on (checkpoint review 2).
  - "Change my answers" goes where "Check your answers" went: About you. The referred screens' help line now says "Change your answers…"; the declined screens keep "Check your answers…".
  - In a bundle, "Change my answers" under a held home goes to the home's About you; anything else goes back to the car (final review).
  - `/quote/car` and `/quote/home` are now `private, no-store`, as My quotes and the pay page are, because their loader carries the customer's details (final review).
  - The bundle car panel's heading is "Volkswagen Golf · KR21 ERB", the variant below it.
  - A plate saved from the second-car step is stored normalised ("KR23PZX"), so cards show it without a space.
- **Preview check (Damion, 7 Dec 2026, as Taurrean Allen):** KRB-Q-34527 showed "Already covered" as designed. Changed from it:
  - A covered bundle names every policy that holds it ("(KRB-755706 and KRB-759616)"), not only the car's.
  - "Bought" is a section heading at the card-title size, and the cards under it drop a heading level.
- **Preview check, the gate (Damion, 8 Dec 2026, phone):** the Tesla found by its plate (TS24 EIV) went through to Your quote, and Buy then showed "You already have cover for this car (KRB-755706)." with no price. The overview's "Get a quote" wraps under "Your policies" on a phone; My quotes as designed.
  - **Kept at the gate (Damion):** no earlier check on the car step. A customer quoting a car they already hold is rare, and the demo plates are prefilled, so it isn't worth the change.
  - **The account shows the customer's name (Damion):** the overview said "Hi John" (the sign-up name) while My quotes said "Taurrean Allen". The account's greeting and menu initials now use the customer record's first and last name when there is one, and the sign-up name only before a first quote (`displayName` in `src/features/account/display-name.ts`, set on `getAccountSummary`). The auth emails still use the sign-up name.
- **Deferred minors:** a waiting referral's card can show a "valid until" date that has passed (decision 7 names only bought, covered and declined); `getMyAddProducts` loads both rating tables just to read the customer; the empty overview's own "Get a quote" link doesn't call `startFresh` (the route still seeds a new journey); matching the refund reason by message prefix follows the existing pattern; a Back→Buy reuse now counts against the 20-an-hour save limit; no tests for the guest loader or a bundle with only the home held at checkout.

**Commit message:** `feat: existing customers can't buy cover they already hold, start a prefilled quote from My quotes or the overview, tell their saved quotes apart, and a referred quote says plainly what happens next`
