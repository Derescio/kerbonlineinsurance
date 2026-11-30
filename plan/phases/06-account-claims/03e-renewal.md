# 6.3e Renewal

**Status:** done (spec approved by Damion, 29 Nov 2026; E2E passed locally on `dev`, 30 Nov 2026; Damion's manual check passed, 30 Nov 2026)
**Phase:** 06-account-claims

## Goal

A car or home policy renews itself. 30 days before it ends, Kerb prices next year on the active rating version and emails the customer. On the policy page, Review renewal compares this year with next, says why the price moved, and lets them change their estimated mileage (car) or choose not to renew. Shortly before the new year starts, Kerb takes the payment and writes the new policy, linked to the old one by `renewal_of_policy_id`.

**Why:** Damion added 6.3e on 23 Nov 2026, so the drawn "Review renewal" card works in the demo, and so the data video (Phase 9) has renewal and retention rows next to 6.3d's cancellations.

## What exists already

- **A policy is bought from a quote.**
  - Every policy has its own `quote_id` and a unique `quote_item_id`. Its details live on that item's rows: `vehicles`, `drivers` and `properties` (keyed by `quote_item_id`), its selected option and add-ons. 6.3b and 6.3c changes edit those rows in place (`applyChangeRows` in [policy-change-rows.ts](../../../src/server/data/policy-change-rows.ts)).
  - `purchase` ([purchase.ts](../../../src/server/quote/purchase.ts)) turns an accepted quote into policies in one transaction: bundle, policies, payments, accepted quote, version 1, audit and the `policy_confirmed` email.
  - `policies.renewal_of_policy_id` exists already (4.2): unique, with a composite foreign key to the same customer's policy. `auto_renew` defaults to true. No code sets either.
- **Re-pricing a policy** is 6.3b's: `loadPolicyForChange` reads the stored rows, `carInputsFromPolicy` and `homeInputsFromPolicy` ([inputs.ts](../../../src/server/policy-changes/inputs.ts)) build rating inputs with ages on the pricing day, and `priceChange` ([price.ts](../../../src/server/policy-changes/price.ts)) prices them. Only one rating version per product is `active`.
- **Payments in Stripe** (5.6b):
  - Annual: a Checkout Session in `payment` mode. **No card is saved for later use** (no `setup_future_usage`).
  - Monthly: a Checkout Session in `subscription` mode. After the purchase, the subscription's `cancel_at` is set to the end of its 12th period ([fulfil.ts](../../../src/server/quote/fulfil.ts)). When it ends there, `customer.subscription.deleted` changes nothing ([webhook-handlers.ts](../../../src/server/payments/webhook-handlers.ts)). The subscription keeps its `default_payment_method`.
  - 6.3b's top-up is a Checkout Session for a policy change ([settle.ts](../../../src/server/policy-changes/settle.ts)), completed by `checkout.session.completed` with a `policy_change_id` in its metadata.
  - Manage payments (`/account/billing`) is a Stripe billing portal session.
- **The daily jobs** ([daily.ts](../../../src/server/jobs/daily.ts)) run once per UTC day in `DAILY_JOBS` order, each safe to run twice. The cron route ([cron-route.ts](../../../src/server/jobs/cron-route.ts)) always runs them with `new Date()`.
- **6.3d** cancellations: a `scheduled` cancellation keeps the policy `active` until its end day. 6.3d decision 5 says 6.3e must not renew a policy with one.
- **The page:** the dates card says "Renews {day after ends_on}" (`DatesStat` in [PolicyDetailPage.tsx](../../../src/features/account/PolicyDetailPage.tsx)). The overview rows say "Renews {date}" (`rowStatus` in [overview-model.ts](../../../src/features/account/overview-model.ts)). The "Make a change" grid has no Review renewal card yet.
- **Figma:**
  - 01 Policy overview (`183:3507`): Review renewal is the fifth card in "Make a change", with a refresh icon, shown all year.
  - 06 Dialog – Review renewal (`183:4336`): two grey boxes, "This year £38.20/mo" and "From 14 Mar 2027 £39.10/mo". Then "Your price went up by 90p because repair costs have risen. Your no-claims discount grows to 6 years." Then "Estimated miles next year" (a select, 6,000), and two radios: "Renew automatically / We'll email you 30 days before" and "Don't renew / Your cover ends on 13 Mar 2027". Then Back and Save.
  - Nothing else is drawn: no home version, no state before the renewal is priced, no failed payment.

## Decisions

1. **A renewal is a quote until it's paid** (Damion chose approach 1, 29 Nov 2026).
   - 30 days out, the job writes a **renewal quote**: a new `quotes` row with a new item per policy, copies of the item's detail rows (vehicle, drivers or property, add-ons, all three tiers' options and the factors), priced on the active rating version. The quote is linked to the policy it renews (see decision 9 for the columns).
   - On the payment day (decision 5), a successful payment turns it into a new `policies` row, with `renewal_of_policy_id` set to the old policy.
   - **That's a new `purchaseRenewal`, not `purchase`** *(from the builder check)*. `purchase`'s `checkQuote` only buys a `priced` quote and locks for the signed-in user. `purchaseRenewal` locks the customer and the renewal quote, checks that it's `renewal_offered`, in date, and that the old policy is still live with no scheduled cancellation. It then reuses `purchase`'s write helpers (`insertBundle`, `insertPolicy`, `insertPayments`, `acceptQuote`, `writeVersion`), and writes its own audit and email. Shared steps move into a helper rather than being copied.
   - **Consent** *(my call, from the builder check)*:
     - The quote's `details_confirmed_at` and `cover_acknowledged_at` are when the customer last saved "Renew automatically" in the dialog, or, if they never opened it, when the `renewal_offered` email was sent. That email asks them to check their details and says the payment will be taken unless they opt out.
     - The new policy's `terms_accepted_at` is the same time.
     - A customer who pays through Pay to renew consents by paying, and their checkout time is used.
     - The 30-day notice is more than the FCA's 21 days, and it shows last year's price next to the new one, as UK renewal rules ask.
   - So a policy row only exists for cover that's been paid for. The overview, documents, billing, lapses, cancellations and changes don't learn a new status.
   - A new policy row was rejected (approach 2: a `pending` status every reader would have to skip). So was extending the old row a year (approach 3: no renewal rows for the data video, and the schema was built for `renewal_of_policy_id`).

2. **Annual auto-renewal charges a saved card** (Damion chose option A, 29 Nov 2026).
   - From this slice on, annual checkout saves the card for later (`payment_intent_data.setup_future_usage: "off_session"`), and so does a 6.3b top-up on an annual policy. The card is attached to the Stripe customer.
   - On the payment day, the job charges that card off-session for the renewal's annual price.
   - **Which card** *(my call, from the builder check)*: the newest card `PaymentMethod` attached to the policy's Stripe customer (annual checkout always has one: `startCheckout` finds or makes it). Nothing new is stored in Kerb: a customer with no attached card, such as one whose policy was bought before this slice, goes straight to "Pay to renew" (decision 6).
   - The PaymentIntent is `off_session: true, confirm: true`, tagged with `kerb_env` and `renewal_quote_id`. Its idempotency key is the renewal quote's id. A decline, `authentication_required` or any other `requires_action` goes to Pay to renew, since Checkout handles 3DS.

3. **Monthly auto-renewal starts a new subscription** *(my call)*.
   - On the payment day, the job creates a new Stripe subscription for the renewal year, on the old subscription's `default_payment_method`, at the renewal's monthly price (a fresh price, as 6.3c's fix). The first invoice is paid at once. Then `cancel_at` is set to the end of its 12th period, as `fulfil` does.
   - The old subscription is left alone, so it ends at its own `cancel_at` as it does today.
   - This was chosen over moving the old subscription's `cancel_at` and price: the timing of the last instalment, the new year's first invoice and the old `cancel_at` all fall within a day of each other. A new subscription also works with the `asOf` test (decision 12), because Stripe takes the first payment straight away.
   - A bundle's monthly renewal is one new subscription for both items.
   - **Two subscriptions for one customer are safe** *(from the builder check)*. The instalment, lapse and retry handlers find `payments` rows by `stripe_subscription_id`, and the new subscription's rows hang off the renewal quote, so a failed invoice lapses only the policy it pays for. They don't overlap in practice: the old subscription's 12th instalment is due in month 11, before the renewal's first one. A test pins that a failure on either subscription touches only its own policy.
   - If the first invoice isn't paid (declined, or 3DS needed), the new subscription is cancelled at once and the renewal goes to Pay to renew.

4. **What gets priced, and how.**
   - The policy's current details, with ages on the new start date (the day after `ends_on`), on the product's `active` rating version.
   - **No-claims grows by a year** for the main driver when the policy had no claim (any `claims` row except a `draft`) in the year. Until 6.4 there are no claims, so it always grows. It's capped wherever the rating tables cap it.
   - **Car:** the estimated mileage is this year's until the customer changes it (decision 7).
   - The cover level, add-ons and voluntary excess carry over. All three tiers are priced and stored as options, so a 6.3b cover change can still pick one later.
   - **Bundles:** one renewal quote carries both items and keeps the bundle saving. A policy set to "Don't renew" is left off it, and the other is priced as a single policy is today. A one-item saving (6.1b, `bundle_policy_id`) is kept only while the other policy is live and renewing.
   - The renewal quote is accepted on the old quote's payment plan. Changing plan at renewal is out of scope.

5. **Timeline**:
   - **30 days before `ends_on`:** the job writes the renewal quote and emails the customer (`renewal_offered`, decision 11). This happens with auto-renew on or off: a customer who said "Don't renew" still gets next year's price, along with "You've chosen not to renew".
   - **Payment day, 3 days before the new start** *(my call: a failed card then leaves the customer days to fix it before cover stops)*. It's a London date: the first run on or after that date charges. A renewal priced late (fewer than 3 days left) is charged on the same run. if auto-renew is on, the job charges (decisions 2 and 3). If the charge succeeds, the renewal policy is written, with `starts_on` the day after the old `ends_on`, and `renewal_confirmed` is emailed. If it fails, or there's no saved card, see decision 6.
   - **Until the payment day,** the customer can change mileage or switch auto-renew either way. After it, the renewal is bought, and leaving is a 6.3d cancellation of the new policy (in cooling-off, a full refund).
   - **A policy with no renewal by `ends_on`** (Don't renew, or unpaid) ends as it does today. Its dates card already says "Ended". The renewal quote is marked `expired`.

6. **When the renewal can't be paid automatically**:
   - The renewal waits as "Pay to renew". The page's dates card says "Ends {day}" in the warning tone, with a "Pay to renew" button that opens a Checkout Session for the renewal: annual in `payment` mode, saving the card; monthly in `subscription` mode, as at purchase. Completing it runs the same renewal purchase, by the webhook or the return page.
   - The customer gets `renewal_payment_needed`.
   - The link works until the end of `ends_on`. After that the job expires the quote and cover ends.
   - The renewal checkout is its own start function, `startRenewalCheckout`, with `renewal_quote_id` in the session metadata. `checkout.session.completed` routes on that metadata, as it routes 6.3b's `policy_change_id`, to `purchaseRenewal`. If that refuses after Stripe has taken the money (the quote expired, say), the payment is refunded, as `fulfil` does.
   - The job doesn't retry a failed charge, because the customer has the button.

7. **Review renewal dialog** (Figma `183:4336`, using `ChangeDialog` as 6.3d does):
   - **Once a renewal is priced:**
     - "This year" shows the current price, per month or per year by plan. "From {new start}" shows the renewal's price.
     - A reason line follows (decision 8).
     - **Car:** "Estimated miles next year", a number field with "miles" after it, under the quote journey's limits (1 to 100,000, from `driver-steps.ts`). Figma draws a select, but the journey asks for a free number, so the dialog does the same *(my call, found while planning)*. Changing it re-prices the renewal quote's car item in place, and the boxes and reason update.
     - The two radios: "Renew automatically / We'll take {amount} on {payment day}" and "Don't renew / Your cover ends on {ends_on}". *(my call: Figma's "We'll email you 30 days before" only fits before the renewal is priced)*
     - Save writes mileage and choice, with audit. Back closes without saving.
   - **Before the renewal is priced** (more than 30 days out): there's no "From" box, just "We'll send next year's price on {day 30 days before ends_on}." Then the radios, with Figma's "We'll email you 30 days before". Mileage isn't shown yet, since there's nothing to price.
   - **Home** has no mileage field, otherwise it's the same.
   - **Card:** Review renewal is in the "Make a change" grid for both products, before Cancel policy, as Figma draws it.
   - **Hidden or refused** when the policy has a scheduled cancellation, is lapsed, has an owed instalment, or has been renewed already. A policy that has a renewal waiting for "Pay to renew" shows that instead.

8. **The reason line**:
   - "Your price went up by {difference} because {reason}." / "went down by …" / "stays the same." Then "Your no-claims discount grows to {n} years." when it grew.
   - **{reason}** names the factor whose multiplier moved most between this year's factors and next year's. Both sides are priced fresh when the renewal is priced: this year is the policy's current details on its own rating version, and next year is the renewal. The old item's stored `quote_item_factors` aren't used, since 6.3b changes leave them stale *(from the builder check)*. Reasons come from a fixed list of phrases per factor: "the main driver is a year older", "you've told us you'll drive fewer miles", and for a new rating version, "our prices have changed". With no clear single factor, the sentence ends after the amount. *(my call: the copy list is the builder's, within the plain-English rules)*
   - The difference is per month for monthly and per year for annual, as the boxes show.

9. **Data**:
   - **Migration 0030:**
     - `quote_items.renewal_of_policy_id`: nullable and unique, pointing at the policy that item renews, with the composite key that makes it the same customer's and product's policy. It's on the item, not the quote, so a bundle's renewal quote links each item to its own policy *(from the builder check)*. Dedupe before the unique index, as the migration rule asks.
     - `quotes.status` gains `renewal_offered`, the state between pricing and payment. `checkQuote` only buys `priced`, so the quote journey can't buy one. Every reader of `quoteStatuses` is checked (saved-quotes lists, `housekeeping.expired_rows`, `expire-session`) so a renewal quote isn't shown as a saved quote or deleted.
     - A renewal quote's `valid_until` is the end of the old `ends_on`, London time. After it, the job sets it `expired`.
     - `payments` rows for a renewal are written by `purchaseRenewal` with `purchase`'s helper.
   - `auto_renew` lives on the old policy, as now. Saving the dialog sets it.
   - The mileage change is written to the renewal quote item's `vehicles` row, never the current policy's.
   - The new policy gets a new `KRB-` reference *(my call: the reference is unique, and each year is its own policy)*. Its page links back with "Renewal of KRB-…".

10. **The overview after a renewal** (Damion chose layout B after the manual check, 30 Nov 2026):
    - **While both years are listed,** the car or home shows once, as a group (like a bundle), with two rows:
      - "This year": `{reference} · {start} – {end}`, with its usual badge
      - "Next year": `{reference} · from {start} · {price with IPT}`, with a "Renewed" badge

      Each row links to its own page. This applies on the Overview and the Policies page, and takes priority over a bundle group.
    - **Once this year has ended,** it drops off the list and next year is an ordinary row, so a customer never sees the same car or home twice.
    - **The Overview's stats** count the two years as one until next year starts.
    - **The policy pages:**
      - The old page's dates card says "Renewed / Starts {day}", with "See next year's policy".
      - The new page's dates card says "Follows {reference}", with "This year's policy" (or "Last year's policy" once it has started) linking back.

11. **Audit and emails**:
    - **Audit:** `policy.renewal_offered`, `policy.renewal_updated` (mileage or auto-renew, before and after), `policy.renewed` and `policy.renewal_lapsed` (ended without renewal, with why: `opted_out` or `unpaid`). Each records amounts in pence and no names.
    - **`policy.renewed` is written twice** (Damion, 29 Nov 2026): once against the new policy with `renewalOf` (the old reference), and once against the old policy with `renewedBy` (the new reference), so each policy's own trail says what happened. The old policy's row, versions, payments, changes and audit are never changed by a renewal.

    **History** (Damion asked, 29 Nov 2026):
    - Each year's policy keeps its own record, and `renewal_of_policy_id` chains the years together.
    - The old policy's page stays reachable from the new one's "Renewal of KRB-…" link. Once ended, it shows its schedule in Documents as "Policy schedule · Expired {ends_on}". 6.2's rule already serves an ended policy's schedule and withholds a car's certificate, and that rule is kept. Only the label is new.
    - **Emails, through the jobs queue:**
      - `renewal_offered`: "Your renewal price for {thing}", with both prices, the reason and the payment day, or "You've chosen not to renew".
      - `renewal_confirmed`: "Your cover continues from {day}", with what was taken.
      - `renewal_payment_needed`: "We couldn't take your renewal payment", with the button's link.
      - Ending with no renewal sends nothing new. *(my call: the customer was told 30 days before)*

12. **The `asOf` test date** (Damion chose option A, 29 Nov 2026):
    - The daily cron route takes `?asOf=YYYY-MM-DD&policy=KRB-…` when `VERCEL_TARGET_ENV` isn't `production` (local, preview and staging). It queues **only the renewals job, for that one policy**, with `runAfter` at 03:00 UTC that day, and runs it straight away with that `now`. Without a valid policy, `asOf` is ignored and a real day runs. Production ignores it and logs a warning. *(changed after the first E2E, 30 Nov 2026: a test day across every policy on `dev` offered renewals to hundreds of others, and the other daily jobs would have acted on everyone a year early)*
    - **The day travels in the job's payload** (`{ asOf }`) *(from the builder check)*. A retry by `/api/cron/jobs`, which runs on the real clock, then still prices and charges for the test day. A daily handler takes its `now` from the payload when it's there.
    - It's still behind the cron secret.
    - Stripe runs in real time, so a charge happens when the job runs.
    - An `asOf` run isn't deduplicated by its day, so a test day can be run again (the jobs are safe to run twice). *(changed while building: a per-day key made a second run of the same test day do nothing)*

13. **New daily job, `policies.renewals`,** placed after `policies.scheduled_cancellations` and before `uploads.cleanup`. Each run:
    - prices renewals for live policies whose `ends_on` is 30 days ahead or closer and which have no renewal quote yet (so a missed day is caught up)
    - takes payment for renewals whose payment day has come
    - expires renewal quotes whose `ends_on` has passed

    It skips policies with a scheduled cancellation, lapsed or cancelled policies, ones already renewed, and **synthetic customers** (the 4.9 seed's: no cards, `.invalid` addresses), so staging's real cron never offers them renewals. *(added after the first E2E, 30 Nov 2026)* Each policy is handled in its own transaction, and one failure doesn't stop the rest.

14. **Changes during the 30 days:**
    - A 6.3b or 6.3c change applied to the current policy after the renewal is priced re-prices the renewal quote, and the dialog shows the new price. *(my call: otherwise next year would forget the change)* The renewal item's detail rows are copied again from the changed policy, then the customer's renewal mileage is put back *(from the builder check)*.
    - A cancellation scheduled during the 30 days expires the renewal quote.
    - Withdrawing it (Keep my policy) lets the next run price a new renewal.

15. **A 2027 rating version, so renewals rise** (Damion chose option A, 29 Nov 2026).
    - The reference data gains a 2027 version per product, effective **1 Jan 2027**:
      - **car:** the base rate +6%, with the reason "repair costs have risen"
      - **home:** the base rate +4%, with the reason "rebuilding costs have risen"

      The rest is copied from the 2026 version. *(my call: the percentages. The builder puts the rise on whichever parameter the rating tables call the base, so every factor's relative effect stays the same)*
    - **Versions are chosen by date.** A new `versionInForce(product, onDate)` returns the non-draft version whose `effective_from` / `effective_to` window covers the date.
      - A new quote uses today (London).
      - A renewal uses its new start date, so a renewal starting on or after 1 Jan 2027 gets the 2027 rates even when it's priced in December.
      - Both existing "status = active" lookups ([reference.ts](../../../src/server/data/reference.ts)) move to it.
    - **Statuses still say what's in force today.** `rating_versions.status` gains `scheduled` (migration 0030) for a version that hasn't started yet. The reference-data script, which `db-deploy` runs on every staging and production build, sets each version's status from the real date: the 2026 version gets `effective_to` 2027-01-01 and stays `active` until then. The one-active index holds. `asOf` never changes a status, so testing a 2027 day on `dev` doesn't move new quotes onto 2027 rates.
    - **The reason** is stored on the version (`rating_versions.price_change_reason`, nullable text, migration 0030). Decision 8 uses it when the version changed and the version's effect is the biggest mover. A version with no reason falls back to "our prices have changed".
    - `dev` and `prod` get the version through `pnpm db:reference`. On `dev`, Damion runs it after the migration, as with every reference change.

## In scope

- The Review renewal card and dialog on car and home pages, in both states, and the "Pay to renew" state.
- Migration 0030, the renewal quote, the `policies.renewals` job, and the renewal purchase for annual and monthly, alone and in a bundle.
- Saving the card on annual checkout and annual top-ups.
- The 2027 rating versions, choosing a version by date, and the `scheduled` status.
- The `asOf` test date on the daily cron route outside production.
- Audit, the three emails, and the overview and page dates after a renewal.

## Out of scope

- Changing payment plan, cover level or details in the Review renewal dialog. They're made through the existing change cards, before or after.
- Retrying a failed renewal charge. The customer has "Pay to renew".
- Renewal reminders before 30 days, and staff overriding a renewal price (6.10 onwards).
- Figma frames for the home dialog, the state before pricing, and Pay to renew. They follow decisions 6 and 7 using existing components, unless Damion draws them first.

## Tests

| Layer | What |
|---|---|
| Unit (rating) | `versionInForce` on 31 Dec 2026 and 1 Jan 2027. The reference script's statuses for today. A renewal starting 1 Jan 2027 is priced on 2027 and shows "repair costs have risen". A new quote today still uses 2026 |
| Unit | Next year's inputs: ages on the new start, no-claims +1 (and not with a claim), mileage override. The reason line's phrases and amounts. Payment day and window edges (31, 30 and 0 days out, the payment day, the day after `ends_on`) |
| Integration | The job writes a renewal quote with copied rows and options, once (run twice). Skips a scheduled cancellation, a lapsed policy and one already renewed. Saving mileage re-prices only the renewal item. A 6.3b change re-prices the renewal. On the payment day, annual with a saved card writes the new policy, payments, version 1, audit on both policies and the email, and leaves the old policy's rows unchanged. Don't renew → no charge, and the quote expires after `ends_on`. A bundle renews as one quote, or one item when the other opted out. Migration checks. `asOf` is ignored in production |
| Integration (Stripe fake) | Annual off-session charge. No saved card or a declined card → Pay to renew, then its Checkout completes the renewal. Monthly: new subscription on the old card, first invoice paid, `cancel_at` after 12 periods, old subscription untouched. Annual checkout and top-up params save the card |
| Component | The dialog in both states, car with mileage and home without. The reason line. Save sends mileage and choice. The card's position, and hidden while a cancellation is scheduled. The dates card's Renewed and Pay to renew states. An ended policy's schedule says "Expired {date}", and the new policy links to the old |
| E2E | Using `asOf`: annual customer → 30 days out, Review renewal shows both prices → change mileage → the price updates → Save → payment day → the new policy shows on the overview, and the old one's page says "Renewed". axe on the dialog at 390, 768 and 1440px |

## Done when

- A car or home policy is priced 30 days before it ends, can be reviewed and opted out of, and renews on its own for annual and monthly, alone or in a bundle, with a new policy row linked by `renewal_of_policy_id`.
- A failed or impossible charge offers Pay to renew, and an unpaid renewal ends the cover on `ends_on`.
- Every renewal writes audit rows and its emails.
- The tests above pass in `ci`.
- Preview manual check by Damion, run locally with `stripe listen` and the `asOf` date on the daily cron route.

## Notes from the build

- **Where the code is:** `src/server/renewals/` holds the maths (`renewal.ts`), offering and re-pricing (`offer.ts`), the charge (`charge.ts`), the purchase (`purchase-renewal.ts`), Pay to renew (`checkout.ts`), the daily job (`run.ts`) and the writes (`writes.ts`). Its rows are in `src/server/data/renewal-rows.ts`. The dialog is `src/features/renewals/ReviewRenewalDialog.tsx`.
- **Migration 0030:** Damion applied it to `dev`, then ran `pnpm db:reference` for the 2027 rates, on 30 Nov 2026. `prod` gets both with the release.
- **Calls made in the build:**
  - `purchase`'s write steps became `writePurchase`, shared with the renewal.
  - The two boxes and the reason line are kept on the `policy.renewal_offered` audit row (amounts and wording, no names), so the page needn't re-price. A re-price writes a new one.
  - A re-price drops the renewal quote and writes a new one. A cancellation drops it, while an opted-out or unpaid renewal is kept, expired.
  - The page decides the renewal's stage by what exists (renewed, asked to pay, offered), then by date.
  - The job never charges on the day a renewal is offered, and the email names the real payment day.
  - A charge that's refunded, or a subscription cancelled after a failed write, is never replayed: a fresh one is taken.
  - A home bought on home v1 (no occupation) can't be priced on the 2027 rates, so its renewal is skipped.
- **From the first E2E run (30 Nov 2026):**
  - An `asOf` call ran across every policy on `dev`, offering renewals to hundreds of others.
  - Damion cleaned `dev` up. `asOf` now needs `&policy=` and runs only that policy's renewals, and synthetic customers are never renewed.
  - Two more bugs it found are fixed: a re-price on a day outside the window dropped the offer, and the dialog reopened with the old figures before the page had reloaded.
- **Fixed from Damion's manual check (30 Nov 2026, KRB-498281, localhost with `stripe listen`):**
  - **The multi-policy saving.** A renewal dropped it when the earning car ended a few days before the home renewed, though the car auto-renews. It's now kept while the other product's policy is live on the start day or set to auto-renew. That took KRB-498281's renewal from £605.92 to £561.75.
  - **"A year".** The card showed the premium without IPT, beside Review renewal's IPT-inclusive "This year". It now shows what's paid, with "Including IPT".
  - **Two rows a year apart for one home read as two homes.** Damion chose the grouped layout (decision 10, B) from two mockups.
  - **The renewal email** promised "your new certificate and schedule" for a home. It now names only the schedule.
  - **The Overview** counted a renewed home twice (policies and "A year") until next year started. Next year's policy is now left out of the stats until then, and a start date in another year shows its year ("Starts 1 Dec 2027").
- **Left for later:**
  - Two paid Pay-to-renew sessions keep the second payment.
  - A closing account is charged and refunded daily until its renewal expires.
  - `getQuoteForPayment` returns a renewal quote by id.
  - Expired renewal quotes aren't purged.
  - A late offer's page shows the scheduled payment day.
  - A change in the last 3 days isn't carried to the bought renewal.
  - A scheduled rating version can't be corrected before it starts.
  - Its `price_change_reason` can't be edited once deployed.

## Sources

- Phase row 6.3e ([phase.md](phase.md)), Damion, 23 Nov 2026.
- Figma `183:4336` (Review renewal) and `183:3507` (Policy overview).
- 6.3b decisions 4 and 5 (re-pricing, pro-rata), 6.3c (fresh Stripe prices), 6.3d decision 5 (no renewal while a cancellation is scheduled), 5.6b (subscriptions and `cancel_at`), 6.1b (multi-policy saving).
