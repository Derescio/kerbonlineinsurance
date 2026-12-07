# 6.11 Staff referral queue

**Status:** done (E2E passed locally on `dev`, 7 Dec 2026; preview to check). Approved by Damion, 7 Dec 2026. Policy changes split out to 6.11b; approval re-prices and replaces the item's price rows; declined quotes stay on the customer's list; every waiting item decided, bundles and business included (Damion, 7 Dec 2026).
**Phase:** 06-account-claims

## Goal

A claims handler (or an admin) opens **`/staff/referrals`** in 6.10's staff console and decides the quotes the rating rules sent to a person:
- **Queue:** quote items still `referred`, the longest-waiting first, each with the rule that referred it.
- **Referral page:** the risk (car and drivers, or the home), the rule that fired, and the price the rater already worked out for the cover level the customer asked for.
- **Approve** with an optional loading of 0–100% and a note, after seeing the loaded price. **Decline** with a reason code and a note.

The customer finds the result on "Continue a saved quote" (`/quote/retrieve`): an approved quote is ready to buy, and a declined one stays on the list, marked declined, with a short history. An email and a bell notification tell them either way.

**Why:** the referral half of underwriting has had no person behind it. The rater refers risks it shouldn't price alone (5.4), saves them for "6.11's review" (5.4's save keeps the cover level asked for), and the customer is told "We need to check a couple of things before we can offer cover" with nothing after it. Only the seed decides referrals today. The E2E proves the loop: a car quote is referred, a handler approves it with a loading, the customer buys it.

## Scope

- **In:** every waiting referred item on a new-business quote: car, home and business, single items and bundles, decided **item by item** (Damion, 7 Dec 2026). The app can't save a bundle with a referred item (5.7b's `saveBundleQuoteFor` refuses it) and has no business journey, but the seed makes both: about 12% of crowd quotes are car + home bundles with one or both items left waiting, and the cast's florist has a business quote referred on purpose (`high_turnover`). Deciding them all means no rebuild of `dev` (which is also staging) and no referral that nobody can ever decide.
- **Out, to 6.11b** (Damion, 7 Dec 2026): **referred policy changes**. Today 6.3b records a referred change as `refused` and tells the customer it can't be done online; nothing waits. Queuing them needs a new waiting state on `policy_changes`, a customer Confirm-and-pay screen after approval and a second E2E, about half a slice again. 6.11b reuses this slice's queue and page.
- **Out:** an assignee for referrals (decision 9); changing the cover level or add-ons on the handler's side; a customer-side business saved-quote card (no business journey; decision 14).

## Approaches

- **Approval re-prices the item and replaces its price rows** (chosen, Damion, 7 Dec 2026). `priceQuote()` runs again from the item's own rating version with the loading as one more factor; in the decision's transaction the item's `quote_item_options` and `quote_item_factors` rows are deleted and the re-run's written, and the quote is re-totalled. Every reader downstream (pay page, checkout, the policy, renewals, the data contract) sees an ordinary quoted item and changes nothing. Deleting is allowed on both tables (only UPDATE is refused, 0002), and each delete is already copied to `deleted_rows`, so the pre-loading price survives there and the decision row keeps the percentage.
  - *Keep the original rows and store the loading on the item:* rejected. Every price reader (8 server files) would have to apply it, and the stored premium would stop being the premium; one reader that forgets it charges or reports the wrong amount.
  - *Issue a new quote on approval:* rejected. Two cards for one car, a new reference the customer never saw, and the history on the card breaks.
- **Declined quotes stay on the customer's list** (Damion, 7 Dec 2026), marked declined, so the customer can see what happened to it. Today a declined quote isn't listed (6.1b decision 10); that stays true for quotes the rater declined on the spot, which the customer saw declined in the journey.

## What exists already

- **Tables:**
  - `quote_items`: `outcome` (`quoted`, `referred`, `declined`), `reason_code` (required unless quoted), `selected_option_id` (FK to the item's own option), `rating_version_id`, `updated_at`. **No `version` column.**
  - `quote_item_options`: one row per cover level per item, premiums `> 0`; append-only for UPDATE, deletes recorded in `deleted_rows` (0002).
  - `quote_item_factors`: the same rules.
  - `underwriting_decisions`: append-only (UPDATE and DELETE refused); `outcome`, `reason_code` (required unless quoted, one of `reasonCodes`), `loading_percent` (null, or 0–100 on a quoted decision only), `decided_by` (to `staff_members`), `note`, `created_at`. The rater's own decision is a row with `decided_by` null.
  - `quotes`: `status` (`referred` while any item waits; `quoteStatus()` in [quote-rows.ts](../../../src/server/data/quote-rows.ts)), the totals (a CHECK reconciles them), `valid_until` (30 days from save, `VALID_DAYS` in [save-quote.ts](../../../src/server/data/save-quote.ts)).
- **Reads** ([referrals.ts](../../../src/server/data/referrals.ts)), `referrals.read`: `staffListReferrals` (offset paging, newest first, own quotes left out) and `staffGetReferral` (the item, its quote and every decision; writes `referral.viewed` in the same transaction; `assertNoConflict`). Neither is used by a page yet.
- **Permissions:** `referrals.read` and `referrals.decide` for claims handlers and admins; `referrals.decide` is unused.
- **No stored inputs:** `quote_items` has no inputs column. The rating inputs are rebuilt from the detail rows (`vehicles`, `drivers`, `properties`, `prior_claims`, `businesses`); 6.3b's `carInputsFromPolicy` / `homeInputsFromPolicy` ([inputs.ts](../../../src/server/policy-changes/inputs.ts)) do this for policies, from rows and a `today`.
- **The cover level:** a referred item keeps the level the customer asked for ([quote-rows.ts](../../../src/server/data/quote-rows.ts), "a referred one keeps the tier asked for"); save forces Comprehensive only when the cover step itself wasn't quoted. A `premium_above_max` referral can be on Essential or Third party.
- **Pricing:** `priceQuote()` ([price-quote.ts](../../../src/features/rating/price-quote.ts)) rates every cover level even for a referred item (the options are stored), keeps the cover level and add-ons asked for (`coverLevel`, `chosenAddons`, "kept for a referred item that a handler approves"), and runs eligibility plus `premium_above_max`.
- **The seed** already plays this slice (`decideReferrals` in [builders.ts](../../../scripts/seed/builders.ts)): decision row with `loading_percent` 0 on approval, item outcome and selected option set, quote re-totalled with `quoteTotals()`, a `referral.viewed` audit row, and a notification "Your quote has been reviewed" / "Good news: we can offer you cover." / "Sorry, we can't offer cover this time." to `/account`.
- **Customer side:** `listMyQuotes` ([quotes.ts](../../../src/server/data/quotes.ts)) lists `priced`, `referred`, `accepted`, `expired` quotes as `ready`, `review`, `bought`, `expired`; [SavedQuotes.tsx](../../../src/features/quote/SavedQuotes.tsx) shows the `review` card's line. Buying reads the stored prices and never re-prices ([purchase.ts](../../../src/server/quote/purchase.ts)).
- **The console:** 6.10's `StaffConsole` in the `_staff` layout, nav items Claims, Reviews, Staff, Audit log; keyset paging, the no-access card, `use-live-refresh`, `requireFresh` + "Confirm it's you", `notify()`, `insertJob` and the email registry.
- **Customer wording rule** (5.4, decisions 3 and 14): a referred or declined quote is never told the threshold that stopped it.

## Decisions

### Queue

1. **Routes:** `/staff/referrals` (the queue) and `/staff/referrals/$reference/$product` (one item, `KRB-Q-12345/home`; a quote has at most one item per product, so the pair names it). Under the `_staff` guard, `private, no-store`. The queue lists **items**, so a bundle with both items waiting is two rows, each showing "Bundle with car" / "Bundle with home".
2. **Nav:** "Referrals" after Claims, for anyone with `referrals.read`, with a badge counting waiting referrals (own quotes left out). A staff member without it who opens the page sees "You don't have access to referrals." (6.8's no-access card).
3. **Filters,** in the URL (`?status=&product=&cursor=`): **status** `waiting` (default, outcome `referred`), `approved`, `declined` (items a handler decided: the latest decision has `decided_by` set); **product** all, car, home, business. Waiting sorts oldest first; decided newest decision first.
4. **Keyset paging** (from 4.5): 25 a page, "Show more referrals", cursor `(created_at, id)` of the last row for waiting, `(decision created_at, decision id)` for decided. `staffListReferrals` changes from `offset` to cursor. New migration: index `quote_items (outcome, created_at, id)`, which serves the waiting list (the phase row asked for `(outcome, created_at)` if the plan shows a sort; the id makes the keyset exact).
5. **Each row:** quote reference; product icon and the risk in one line ("Ford Focus · AB12 CDE", "3-bed semi · M14", "Florist · £6.2m turnover"); a "Bundle" tag on a bundle's item; customer name; the rule in staff words (decision 13); the cover level and its price before loading; "Referred 3 Dec, 14:02" and how long ago; for decided rows the outcome, loading and who. Cards on a phone.
6. **Freshness:** reloads every 30 seconds while visible and on focus (6.10's `use-live-refresh`).

### Referral page

7. **Layout:**
   - **Header:** reference, product, "Waiting 2 days" or the outcome badge, and the actions (approve, decline) while waiting.
   - **Why it was referred:** the rule in staff words, with the figure that tripped it where the rule has one ("Insurance group 46, above the referral line of 40"; staff may see thresholds, customers never), and the named driver when the rule names one.
   - **The risk:** car, main driver and named drivers (age, licence, claims and convictions), the home (property, rebuild and contents values, security, past claims), or the business (trade, turnover, employees, cover sections), from the stored detail rows; postcode district, start date.
   - **On a bundle:** the other item, with its outcome and a link to it when it's waiting too, and a line on what a decision does to the bundle (decision 11).
   - **The price:** the selected cover level's premium, add-ons, IPT and fee, from the stored rows, and the rating version.
   - **The customer:** name and email (contact only; mobile if held). Opening the page is audited (decision 8).
   - **History:** every `underwriting_decisions` row, rater first ("Referred by the rater: high_vehicle_value"), then any handler decision with name, code, loading and note.
8. **Audit on open:** `staffGetReferral` keeps writing `referral.viewed`, limited to one row per person per referral per 15 minutes (6.10's `claim.viewed` rule), so the page's refresh doesn't flood the log.
9. **No assignee** (my call, agreed in the playback, 7 Dec 2026): referrals are quick single decisions; two handlers acting at once is covered by the stale refusal (decision 11). 6.8b's `staffDeactivate` needs no change.

### Deciding

10. **Approve:** a dialog with **loading** (0–100%, whole numbers, default 0) and an optional **note** (500 characters, staff-only). As the loading changes the dialog shows the new annual total (a preview call that prices without writing). "Approve at £612.40" confirms.
11. **The write** (`staffDecideReferral`, `referrals.decide`, `defineWrite` with an idempotency key, `requireFresh`, 2FA by the `_staff` guard). One transaction:
    - Lock the item (`select … for update`); if its outcome isn't `referred`, refuse "This referral has already been decided" (the stale check; `quote_items` has no `version`, and the outcome is the state). `assertNoConflict` on the quote's customer.
    - **Approve:** rebuild the item's inputs from its detail rows **as of the day it was saved** (the item's `created_at`, London date; my call: so the approved price is exactly the referred price plus the loading, and a birthday while it waited changes nothing); load its own rating version's tables; `priceQuote()` with the item's own cover level and chosen add-ons, `loadingPercent` and `underwriterApproved: true` (decision 12); delete the item's options and factors and insert the re-run's (clear `selected_option_id` first, for its foreign key); set `outcome = 'quoted'`, `reason_code = null`, `selected_option_id` to the new option at the item's cover level; re-total the quote with `quoteTotals()`, applying the 6.1b multi-policy saving by the same rule as saving a quote, checked against the policies the customer holds at approval (my call: it's the customer's current position that the saving rewards); set `status` by `quoteStatus()`; set `valid_until = now + VALID_DAYS`; if the item's `start_date` has passed, move it to the decision day (my call: cover can't start in the past, and the age date stays the save date). Add-on rows and prices stay as they were.
    - **Decline:** `reason_code` (defaults to the item's own; a handler may choose another from `reasonCodes`), `outcome = 'declined'`, `selected_option_id = null`, add-ons unselected; quote status by `quoteStatus()` (`declined`).
    - **Bundles:** only the decided item is re-priced; `quoteTotals()` re-totals over every quoted item on the quote, so the bundle discount appears once both car and home are quoted and drops if one is declined (the other item is then bought alone at its own price). While the other item still waits, `quoteStatus()` keeps the quote `referred`, and the customer is told only once the last item is decided (one notification and one email for the quote, covering each item's outcome).
    - **Business:** inputs rebuilt from the `businesses` row (a `businessInputsFromRows` beside 6.3b's car and home rebuilders); otherwise the same write.
    - Insert the `underwriting_decisions` row (`decided_by` the actor, `loading_percent` on approval, `note`); audit `referral.approved` or `referral.declined` (new actions, entity `quote_item`, with the loading or code in the details); `notify()`; `insertJob` for the email.
    - A double submit with the same key returns the first result; with a new key it's refused as stale.
12. **`priceQuote()` gains two request fields:**
    - `loadingPercent` (0–100): one more factor, "Underwriter loading", multiplied into every cover level's premium after rating and before the minimum premium; shown in the factors like any other. **Premium only** (my call): add-ons are fixed-price extras that don't carry the risk the handler loaded, so their rows stay untouched.
    - `underwriterApproved`: skips eligibility and `premium_above_max` (the person has decided), but never the cover-area decline (no rates exist outside the market).
    The re-run uses the item's **original** rating version, so the approved price is the referred price plus the loading, even if rates changed since.

### What the customer sees

13. **Wording**, one table in `src/features/rating/reason-copy.ts` with two lines per reason code: a staff line (with the figure) and a customer line (never a threshold, 5.4). Customer lines are neutral and plain, for example `high_vehicle_value`: "The car's value is above what we can cover online"; `past_claims`: "The number of past claims is more than we can cover online"; `premium_above_max`: "The price for this cover is above what we can offer online". Every code needs both lines; a unit test checks the table is complete.
14. **Saved quotes** (`/quote/retrieve`, `listMyQuotes`):
    - A new state **`declined`** for a quote whose item a **handler** declined (latest decision has `decided_by`). The rater's on-the-spot declines stay unlisted.
    - **A referral never shows "expired" while it waits** (my call): today `stateOf` checks expiry before `referred`, so a referral older than 30 days reads "expired" though nobody has looked at it. Order becomes bought → declined → review (still `referred`) → expired → ready. The queue flags a referral waiting more than 30 days ("Over 30 days"), and approval gives it a fresh 30 days (decision 11).
    - **Approved:** the quote is `priced`, so the card is today's `ready` card with "Continue quote" and the loaded price.
    - **Declined card:** "Declined" badge, the risk line, the customer reason (decision 13), no action. Expiry doesn't apply to it.
    - **A bundle with one item declined and one approved** is `priced` and shows the `ready` card for the approved item, with the declined item listed under it with its reason and no price.
    - **Business:** the saved-quote list has no business card (no business journey). Today `listMyQuotes` maps any item without a vehicle to "home", so the builder leaves business quotes out of the list; the customer learns the result from the bell and the email.
    - **History line** on reviewed cards (approved or declined): "Referred 3 Dec · Reviewed 5 Dec · Approved" / "Declined", from the item's `created_at` and the handler's decision `created_at`.
15. **Notifications:** `notify()` with the seed's wording ("Your quote has been reviewed"; "Good news: we can offer you cover." / "Sorry, we can't offer cover this time."), linking to `/quote/retrieve` (the seed's `/account` link changes to match). **Email:** two templates, `referral_approved` (name, quote reference, the risk, the annual total, valid until, link) and `referral_declined` (name, quote reference, the risk, the customer reason, link), queued as jobs.

### Tests

16. **Unit:** `priceQuote()` with a loading (each level's premium × (1 + loading), the factor listed, the minimum premium still applied) and with `underwriterApproved` (no referral, cover-area decline kept); the reason-copy table is complete; `stateOf` gives `declined` only for a handler's decline.
17. **Integration** (the phase's 6.11 row): customer refused both writes; a stale (already decided) referral refused; approve writes the decision, re-prices with the loading, replaces the options and factors, re-totals, sets `valid_until`, audits, notifies and queues the email in one transaction; decline likewise; a bundle stays `referred` until both items are decided, gets the bundle discount when both are approved and loses it when one is declined, and notifies once; a business item approves from its rebuilt inputs; a double submit makes one decision; `referral.viewed` throttled; own quote refused (`assertNoConflict`); keyset paging never repeats or skips.
18. **Browser:** the queue (rows, filters, empty state, no access), the referral page, the approve dialog's preview, decline, the declined and reviewed saved-quote cards.
19. **E2E** (`e2e/staff-referrals.spec.ts`, in `e2e.yml`): a car quote whose details trip a referral is saved → a fresh staff account (the 6.10 recipe) approves it with a 20% loading → the customer opens "Continue a saved quote", sees the loaded price and buys it (Stripe test card, the 5.6b local recipe).

### Figma

20. **Designed in Figma first**, reusing 6.10's console frames: the queue (desktop and phone), the referral page, the approve dialog with the preview, the decline dialog, and the customer's declined and reviewed saved-quote cards. Brief: [11-figma-brief.md](11-figma-brief.md). Drawn 7 Dec 2026; handoff note `373:19079`.

| Frame | Node |
|---|---|
| Referrals · Waiting (web / mobile) | `370:23620` / `370:23877` |
| Referrals · Over 30 days | `370:24081` |
| Referrals · Approved / Declined | `370:24270` / `370:24450` |
| Referrals · Product select open | `370:24630` |
| Referrals · No referrals waiting / No matching | `370:24890` / `370:25054` |
| Referral · Waiting (web / mobile) | `370:25256` / `370:25512` |
| Referral · Bundle item, home | `370:25731` |
| Referral · Business item | `370:25967` |
| Referral · Approved +15% / Declined | `370:26192` / `370:26380` |
| Approve · Loading +20% (web / mobile) | `370:26650` / `370:26787` |
| Approve · Loading error (web / mobile) | `370:26896` / `370:27046` |
| Decline · Own rule / High vehicle value / Reason select open | `370:27171` / `370:27300` / `370:27424` |
| Confirm it's you over Approve | `370:27558` |
| Referral · Already decided | `370:27892` |
| Toasts · Approved / Declined | `370:28035` / `370:28090` |
| Referrals · No access | `370:28142` |
| Console menu open, Rosa (mobile) | `370:28228` |
| Saved quotes · Approved (web / mobile) | `370:28537` / `370:28605` |
| Saved quotes · Declined (web / mobile) | `370:28683` / `370:28748` |
| Saved quotes · Bundle, one declined | `370:28823` |

**From the handoff:**
- **Icon:** the file has no scales or clipboard-check icon, so Referrals uses the existing **shield-check**, and the business risk uses file-text. Build with those.
- **Sample figures don't reconcile:** the brief's sample figures were mine and don't add up. The queue showed £2,184.00 against a detail total of £2,304.20, and the +20% total of £2,751.84 isn't a straight 20% on the premium with IPT on top. The frames keep them as given. The code works every figure out with `priceQuote()`/`quoteTotals()`, and the tests use their own fixtures, not the brief's numbers.
- **The queue's price column** is the item's **annual total** at its cover level before any loading (my call, settling the brief's mismatch).
- **Missing customer wording:** the decline frames show "High insurance group" preselected without its customer line. `REASON_COPY` (Task 1) supplies every code's line.

## Left to the builder

- The query that finds a handler-decided item's latest decision for the list and the saved card (a lateral join or `distinct on`).
- Whether the preview is a separate read (`staffPreviewReferral`, `referrals.decide`) or the dialog prices in the browser from the stored factors; the server re-prices regardless.
- The staff line's figure per rule: from the stored inputs and the rating version's threshold parameter.

## Notes from the build

- **Where the code is:**
  - Pricing: `priceQuote()` takes `loadingPercent` and `underwriterApproved` (`src/features/rating/price-quote.ts`); reason wording and short names in `src/features/rating/reason-copy.ts` (`REASON_COPY`, `REASON_LABELS`, `staffReasonLine`).
  - Data: reads and the decide write in `src/server/data/referrals.ts`; the rebuilt request (`itemRequest`), re-totalling (`retotal`) and the nav count (`waitingCount`) in `src/server/data/referral-rows.ts`, whose `itemDetailRows` 6.3b's `loadPolicyForChange` now shares. Business inputs: `businessInputsFromRows` in `src/server/policy-changes/inputs.ts`. Migration `0036_staff_referrals.sql` (one index).
  - UI: `src/features/staff/referrals/` (queue, page, dialogs, write hook); routes `/staff/referrals` and `/staff/referrals/$reference/$product`; the customer's cards in `src/features/quote/SavedQuotes.tsx`.
  - Tests: `src/test/referred-quote.ts` saves car, home and business referrals the real way; `referrals.int.test.ts`, `referral-rows.int.test.ts` (rebuilt rows price to the stored premium), `e2e/staff-referrals.spec.ts` (a group-47 Mercedes-AMG A 45 S).
- **Changed from the spec, or settled while building:**
  - Staff reason lines say "at" or "above" the line ("in" or "before" for a build year), because eligibility refers at the line itself.
  - A declined row in the queue has no cover level or price (decision 11 clears the selected tier); it shows "—".
  - The approve dialog previews 0% too, so its button shows the total the decision will write, savings included; a failed preview stays in the dialog ("We couldn’t price that loading. Try again.") and only the write reports "already decided".
  - The pay page leaves a handler-declined item out of a bundle, matching what purchase buys (found in checkpoint review 2).
  - The saved-quote card keeps the shipped card family and adds the badge, reason and history line from the frames.
  - A tampered or mismatched queue cursor is refused as not found (checkpoint review 1).
  - The index migration isn't on `dev` yet; the journey doesn't need it. It goes on with the next `db:migrate`.
- **Preview check (Damion, 7 Dec 2026, laptop):** the queue and a car referral page as an admin. Fixed: "1 years’ licence" now reads "1 year’s licence", and the queue keeps "KRB-Q-93909 · Car" on one line. Seen and left: a waiting referral whose customer's account is closed (`closed+…@closed.invalid`) is the seed's doing; in the app, closing an account deletes its unbought quotes, so none can be waiting.
- **Preview check, decisions (Damion, 7 Dec 2026, laptop):** declined KRB-Q-93909 ("Car value too high", with a note) and approved KRB-Q-90042 at +20% (£1,640.16 → £1,968.20): toasts, badges, History with the Internal note and the nav count (79 → 77) all as designed. Both customers were the seed's closed accounts, so each decision queued an email to a `closed.invalid` address; it sits queued, as 6.10's claim emails to `kerb-synthetic.invalid` already do. Follow-up outside 6.11: the email job should skip `.invalid` addresses.
- **Preview check, customer journey (Damion, 7 Dec 2026, laptop and phone, as Taurrean Allen):** a car referral (Mercedes-AMG A 45 S) approved at +20% and bought (KRB-138993, monthly), and a home referral declined; My quotes, the bell and the purchase all as designed. Added from it:
  - **Search** by customer name or quote reference beside the Product filter (`?q=`; plain text, `%` and `_` taken literally; a GET form, so it works before the page's scripts load).
  - **Reasons by product** (`REASON_CODES_BY_PRODUCT`): the decline list shows only the product's own reasons, its rule first; the server refuses a reason from another product.
  - **The price card shows the saving**: the multi-policy saving or the bundle share, so its total matches the approve button, the toast and the customer's card (it showed £3,083.32 against £2,836.65, the 8% saving for Taurrean's home policy).
- **Deferred minors:** an idempotency key kept after a network failure is reused if the handler then edits the loading (shown as a generic error); the queue's 30-second refresh drops pages loaded with "Show more"; a rater-declined item inside a half-decided bundle shows without a Declined label; an own quote answers "conflict of interest" rather than "not found" (as 6.10's claims do).

**Commit message:** `feat: a staff referral queue at /staff/referrals to approve a referred quote with a loading or decline it, and the customer's saved quote shows the result`
