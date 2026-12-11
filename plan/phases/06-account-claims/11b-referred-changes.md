# 6.11b Referred policy changes

**Status:** done (E2E passed locally on `dev`, 9 Dec 2026; preview to check). Approved by Damion, 8 Dec 2026.
**Phase:** 06-account-claims

## Goal

When a policy change trips a rating rule, the customer can **send it for review**, instead of hitting "We can't make this change online." and a dead end. It waits in 6.11's referral queue. A handler approves it with an optional loading, or declines it. Then the customer **confirms and pays** the difference through 6.3b's change flow, on the day they confirm.

The approval stays on the policy, tied to the risk it covered: that car, that driver, that home at the figure approved. It prices every later change and the renewal, so an approved risk isn't referred again by the rule a handler already accepted, and it comes off when that risk goes. Policies bought from a quote 6.11 approved get the same treatment.

Also from 6.1c (decision 21): the queue hides referred quotes for cover the customer has since bought.

**Why:** 6.3b decision 17 and 6.11's split (Damion, 7 Dec 2026). Today a referred change is recorded as `refused` and nothing waits, so a customer who replaces their car with a high-group one has no way forward online. 6.11 put a person behind referred quotes; this slice does the same for changes, reusing its queue, page and dialogs.

## Scope

- **In:** every change kind that can refer: `address`, `driver_added`, `driver_removed` (if a rule can fire), `cover`, `car_replaced`, `home_contents`, `home_security`; car and home policies, annual and monthly, single and bundled.
- **In:** carrying the loading and the approved rules into later changes and the renewal offer (Damion, 8 Dec 2026), tied to the approved risk (Damion, 8 Dec 2026).
- **In:** policies bought from a quote 6.11 approved: purchase records the approval, and the migration backfills the ones already bought *(from the builder check: without it those policies refer on every change and get no renewal offer)*.
- **In:** hiding quote referrals for cover the customer now holds (6.1c decision 21).
- **Out:** cancellations (they never refer). Referrals where the policy **as it stands** is referred (the "before" side): there's nothing to load a change against, so these stay "We can't make this change online." *(my call)*
- **Out:** a renewal that refers for a **new** rule (one never approved). It still gets no offer, as today ([offer.ts:207](../../../src/server/renewals/offer.ts)). Queuing renewals is a later slice.
- **Out:** an assignee, and changing the request on the handler's side (as 6.11).

## Approaches

- **Where the decision lives: extend `underwriting_decisions`** (chosen, Damion, 8 Dec 2026). Add a nullable `policy_change_id`, make `quote_item_id` nullable, and check that exactly one is set. A referred change gets the rater's row (`decided_by` null) when it's sent for review, and the handler's row when it's decided, the same pattern as a quote. One append-only history of every underwriting decision, one data-contract table for Phase 9, and the table's existing checks (reason required unless quoted, loading 0–100 on approval only) hold for changes for free.
  - *The decision on the `policy_changes` row:* rejected. That table is mutable, so a decision could be overwritten, and quote and change decisions would live in two shapes.
  - *A new `policy_change_decisions` table:* rejected. The same checks twice, and every view across both (queue, counts, history, contract) unions them.
- **What the loading applies to: the whole policy premium from the change on** (chosen, Damion, 8 Dec 2026). The changed risk is what got riskier, so the customer pays `after × (1 + loading) − before` for the rest of the year (6.3b's pro-rata, IPT on it). *Loading only the change's difference* was rejected: it isn't how a riskier risk is priced, and on a change that lowers the price it would load a discount.
- **At renewal: carry the loading into next year's price** (chosen, Damion, 8 Dec 2026), rather than send the renewal back to a handler.
- **An approval covers the risk it was given for** (chosen, Damion, 8 Dec 2026): a rule on a subject (this car, this driver, this home) up to the figure approved, cleared when that subject goes. *Bare rule codes for the whole policy* were rejected: any later group-45 car or older driver would skip review, and a customer who swapped to a Fiesta would keep paying the loading.

## What exists already

- **6.3b/6.3c/6.3d changes** ([src/server/policy-changes/](../../../src/server/policy-changes)): `priceMyPolicyChange` runs as each form becomes complete ([writes.ts](../../../src/server/policy-changes/writes.ts)). When `priceChange` ([price.ts](../../../src/server/policy-changes/price.ts)) finds the "before" or "after" side referred or declined, `recordRefused` writes a `policy_changes` row (`status = refused`, `outcome` and `reason_code` set, no money) and the dialog shows `CANT_CHANGE_ONLINE`. **These rows are typing-time price checks, not requests**, so the queue must not list them; old ones stay as they are.
- **`policy_changes`** ([schema/policies.ts](../../../src/server/db/schema/policies.ts)): `kind`, `request jsonb`, `from_version`, `outcome`, `reason_code`, `settlement`, `amount_pence`, `status` (`priced`, `awaiting_payment`, `applied`, `failed`, `abandoned`, `refused`, `scheduled`, `withdrawn`); one `awaiting_payment` per policy (partial unique index). `confirmMyPolicyChange` takes a `priced` row's id, prices again under the policy lock, and applies or starts the top-up.
- **Pricing:** `priceSide` builds the request with `itemRequest()` (also used by 6.3e's renewal) and runs `priceQuote()`. `priceQuote()` already takes `loadingPercent` and `underwriterApproved` (6.11), but `underwriterApproved` skips **all** of eligibility. `eligibility()` ([price-quote.ts](../../../src/features/rating/price-quote.ts), rules in [eligibility.ts](../../../src/features/rating/eligibility.ts)) returns the **first** rule that fires.
- **The no-band referral:** a replacement car the policy's rating version has no band for is turned into `{ outcome: "referred", reasonCode: null }` (`priceNewSide`). `underwriting_decisions` requires a reason unless quoted.
- **6.11's queue and page** ([src/features/staff/referrals/](../../../src/features/staff/referrals), reads and the decide write in [referrals.ts](../../../src/server/data/referrals.ts)): items only, keyset paging, Product filter, search, nav badge (`waitingCount`), `referral.viewed` throttle, Approve dialog with a live preview, Decline dialog with `REASON_CODES_BY_PRODUCT`, `REASON_COPY` staff and customer lines. Its readers of `underwriting_decisions` join on `quote_item_id`; the "latest decision" query is `distinct on (quote_item_id)`.
- **Renewal** ([src/server/renewals/offer.ts](../../../src/server/renewals/offer.ts)): prices next year with `itemRequest()` on the version in force on the start date; any referred item → no offer. A change applied during the 30 days re-prices the renewal (6.3e decision 14).
- **Notifications and email:** `notify()`, `insertJob`, the email registry; 6.3b's `policy_changed` email.

## Decisions

### The customer sends it

1. **Refused becomes a choice** when only the **after** side refers (the before side quoted) and the outcome is `referred` (not `declined`). The dialog shows "We need to check this change before we can make it." with the customer line for the reason (6.11's `REASON_COPY`, never a threshold), **Send for review** and Back. A declined after-side, or a referred before-side, keeps today's `CANT_CHANGE_ONLINE`.
2. **Send for review** (`sendMyChangeForReview({ reference, change, idempotencyKey })`, `signed_in`, `defineWrite`): under the policy lock, re-runs eligibility and `priceChange` for today; if it still refers on the after side, writes a `policy_changes` row with `status = referred`, `outcome = referred`, the reason code and the request, plus a rater `underwriting_decisions` row (`policy_change_id`, `outcome = referred`, the code, `decided_by` null). Audits `policy.change_referred` (no names, as 6.3b). The price check rows written while typing stay `refused` and never reach the queue.
3. **One waiting change per policy:** a partial unique index on `policy_changes (policy_id)` where `status in ('referred', 'approved')`. Sending a second while one waits is refused with "You already have a change waiting for review."
4. **The policy page** shows a **"Change waiting for review"** card above "Make a change": the change in one line ("Replace car with Mercedes-AMG A 45 S", "Add driver: partner"), "Sent 8 Dec", and **Withdraw** (status `withdrawn`, audit `policy.change_withdrawn`).
5. **Other changes stay allowed while one waits.** Applying any change, scheduling a cancellation, or the policy ending/lapsing makes the waiting one stale: it moves to `withdrawn` with `failure_reason = 'stale'` in the same transaction, and the card tells the customer once ("Your change for review was withdrawn because your policy changed. Please send it again."). *(my call: blocking all changes for days is worse than asking again)*

### The handler decides

6. **The queue** gains a **Type** filter, New quote / Policy change (`?type=quote|change`, default all), beside Product. A change row shows the policy reference, product icon, the change in one line, a "Policy change" tag, the customer, the rule in staff words, the policy's annual total today and the after price before loading, and "Sent 8 Dec, 14:02". Waiting sorts oldest first across both types; the badge counts both. Keyset paging stays exact across the union (cursor carries the type).
7. **The change page** `/staff/referrals/change/$id` (the change's uuid; a policy has no per-change reference): header with the policy reference and "Waiting 2 days"; **Why it was referred** (staff line with the figure); **The change** (what was asked, from `request`, beside what the policy has now: old car → new car, the new driver's age, licence and relationship, old → new address district, cover level and add-ons, contents value); **The policy** (risk as it stands, payment plan, dates, days left, any existing loading); **The price** (before, after, after with the loading, the year's difference, and what the customer would pay today: top-up, refund, or per instalment; worked out live in the preview); **The customer**; **History** (rater row, handler row, and any earlier approvals on this policy with their loading). Opening it audits `referral.viewed` with 6.11's 15-minute throttle, entity `policy_change`.
8. **Approve / Decline** reuse 6.11's dialogs. Decline offers the product's reasons. The write `staffDecideChangeReferral` (`referrals.decide`, `requireFresh`, idempotency key, `assertNoConflict` on the customer) in one transaction:
   - Lock the change row; refuse "This referral has already been decided" unless `status = referred` (stale check), and refuse "This change is no longer waiting" if the policy's `version` has moved past `from_version` (and withdraw it).
   - **Approve:** insert the decision (`policy_change_id`, `quoted`, `loading_percent`, note, `decided_by`), set `status = approved`, `outcome = quoted`. **No money is written.** The approval fixes the loading and the rules accepted, not the price. Audit `referral.approved`, `notify()`, `policy_change_approved` email.
   - **Decline:** decision row with the reason; `status = declined` (new status); audit `referral.declined`; `notify()`; `policy_change_declined` email with the customer reason.
9. **What an approval accepts:** every refer rule the **after** side trips, not just the first, each on its subject and figure (decision 14). `eligibility()` gains a way to return all referring hits, each with its code, subject and figure (decline rules unchanged). They're worked out at approval from the change's request and stored in `policy_approvals` as pending (not live until the change applies), so a change that trips two rules isn't referred again at Confirm by the second. *(my call: `eligibility()` returns the first hit only, which would bounce a two-rule change back after approval)*

### The customer confirms

10. **After approval** the waiting card becomes "Approved: confirm by {date}". The approval lasts **30 days or to the day before `ends_on`, whichever is first** *(my call, as 6.11's quote approval)*. After that it's `abandoned` (`failure_reason = 'expired'`) when next read.
    - **Confirm change** opens the change dialog read-only on the approved request (**the request is locked**; to change anything the customer withdraws and sends a new one), priced for today **with the loading**: the after side gets `loadingPercent` and skips the pending approvals. The price line and settlement are 6.3b's, unchanged.
    - **The approved row stays put until it's applied or expires** *(my call, from the builder check)*. The price call takes the approved change's id (`priceMyApprovedChange({ changeId })`) and writes an ordinary `priced` row with `approved_change_id` pointing back to it. Confirm, the top-up, the webhook, `abandonMyPolicyChange` and `PRICE_CHANGED` all work on that priced row as 6.3b does, so closing the dialog, a price move or an expired top-up checkout abandons only the priced row and the approval survives. When the priced row applies, the approved row moves to `applied` with it, and its pending approvals go live (decision 14).
11. **If it refers again at Confirm** (a rule not approved fires, for example a birthday while it waited), the dialog offers **Send for review** again as a new change. If the loaded after-price is declined, `CANT_CHANGE_ONLINE`.
12. **Declined** card: "We can't make this change", the customer reason, and Dismiss (hides it; the row stays `declined`).
13. **Bell and email** on approval and decline, linking to the policy page. Wording follows 6.11's ("Your change has been reviewed"; "Good news: we can make your change." / "Sorry, we can't make this change.").

### The loading stays on the policy

14. **Approvals are tied to the risk** (Damion, 8 Dec 2026). A new table **`policy_approvals`**, one row per accepted rule:
    - `policy_id`, `reason_code`, `subject` (`vehicle`, `driver` or `property`), `subject_key` (the car's registration, or its catalogue variant id when it has none; the `drivers` row id; the `properties` row id), `approved_figure` (the figure the rule tested, for figure rules: insurance group, vehicle value, contents value, rebuild cost, past claims; null for rules without one), `loading_percent`, `underwriting_decision_id` (the handler's row), `live_from` (null while pending), `cleared_at` and `cleared_by_change_id`. Rows are inserted and later cleared, never otherwise updated.
    - **A hit is accepted** when a live approval has the same code and subject and the hit's figure is at or below `approved_figure`. A bigger contents value, a higher-group car or another driver refers again.
    - **Clearing:** an applied change that removes the subject clears its approvals in the same transaction (a car replaced, a driver removed). A change that keeps the subject but lowers the figure leaves the approval (it still covers it).
    - **The loading:** `policies.loading_percent` (smallint, null when none) is the loading of the newest live approval, set on apply and recomputed on clearing, so it comes off when the last approval goes. A later approval with its own loading **replaces** the percentage *(my call: the handler sees the existing loading and approvals on the page and decides the whole risk; loadings don't stack)*.
    - The version snapshot carries the loading and the live approvals (`snapshotVersion` bumps; older snapshots read as none).
15. **Every later price uses them:** `itemRequest()` passes the policy's `loadingPercent` and its live approvals; `priceQuote()` gets `approvals` (accept a hit that matches one, as above) beside 6.11's `underwriterApproved` (skip all). Both sides of a later change are priced with them, so adding a partner to an approved high-group car prices normally, the before side of a car swap still includes the loading, and the after side (a new car, with the old car's approvals cleared and no loading left) prices on its own merits.
16. **Renewal carries them** (Damion, 8 Dec 2026): `offer.ts` prices with the policy's loading and live approvals, on next year's version. The renewed policy gets copies of the live approvals, with `subject_key` remapped to the renewal item's own `drivers` and `properties` rows (registrations carry as they are), and the same loading. A hit no approval covers still means no offer. The Review renewal dialog's "why the price moved" ignores the loading factor (it's in both years).
16b. **Policies from a quote 6.11 approved** *(from the builder check)*: `purchase()` (and `purchaseRenewal` for nothing new) writes the bought item's approval to `policy_approvals`: the hits its rebuilt inputs trip on its own rating version, with the handler decision's loading, live from the start. Migration 0037's backfill does the same for policies already bought from a handler-approved item (the item's latest decision has `decided_by` and `outcome = quoted`). The hits need the rating code, so the backfill is a script run once after the migration (`pnpm db:backfill-approvals`, idempotent), not SQL; until it runs, those policies behave as today.
17. **The no-band car** gets a reason code, `vehicle_not_rated`, added to `reasonCodes`, `REASON_COPY` (staff: "No rating band for this car in rating version {n}"; customer: "We need to check the details of this car") and the car's reason list. Approving one is allowed only if the version can price it; it can't, so its Approve is disabled with "This car can't be priced on the policy's rates" and the handler declines *(my call; the alternative, pricing it on a newer version, breaks 6.3b's "priced on the version it was bought on")*.

### Hiding quotes for cover held (6.1c decision 21)

18. The waiting quote list leaves out items whose cover the customer now holds (6.1c's `heldCover` rule: a live policy for the same car registration or the same property). The page for one shows "The customer has since bought this cover" and no actions. The badge count matches.

### Data

19. **Migration 0037:**
    - `underwriting_decisions`: `quote_item_id` nullable, `policy_change_id uuid` references `policy_changes` (restrict), check `num_nonnulls(quote_item_id, policy_change_id) = 1`, index on `policy_change_id`.
    - `policy_changes`: statuses `referred`, `approved`, `declined` added to the check; `approved_change_id uuid` (self-reference, restrict); the one-waiting partial unique index; an index `(status, created_at, id)` for the queue.
    - `policies`: `loading_percent smallint` (0–100 check).
    - `policy_approvals` (decision 14), with an index on `(policy_id)` where `cleared_at is null`; UPDATE allowed only to set `live_from`, `cleared_at` and `cleared_by_change_id` (a trigger, as the other guarded tables do).
    - `reasonCodes` checks gain `vehicle_not_rated`.
    - No SQL backfill (no rows are waiting today); approved-quote policies get theirs from the script in decision 16b. Damion runs it on `dev` after `db:migrate`.
20. **6.11's readers keep to quotes:** every `underwriting_decisions` read in [referrals.ts](../../../src/server/data/referrals.ts), [quotes.ts](../../../src/server/data/quotes.ts) and the seed filters `quote_item_id is not null` (the `distinct on` would otherwise group every change decision under null).
21. **Data contract:** `underwriting_decisions` grain becomes "one underwriting decision on a quote item or a policy change", with the new column; `policies` and `policy_changes` list their new columns; `policy_approvals` joins as a copied table, mutable on its own `created_at`/`cleared_at` (the builder picks the change column the contract's test accepts). Phase 9 notes: the loading is on the policy and on each version, and what it covers is in `policy_approvals`.
22. **Seed:** no waiting changes seeded *(my call: `dev` isn't rebuilt; the E2E and the preview check make them)*.

### Tests

23. **Unit:** `priceQuote()` with `approvals` (accepts a matching hit at or below the figure; a higher figure, another subject or a new rule still refers; declines never accepted); eligibility listing all referring hits with subject and figure; `REASON_COPY` still complete with `vehicle_not_rated`.
24. **Integration:** send for review writes the row and the rater decision, refused for a before-side referral, a declined after-side and a second waiting change; withdraw; stale on another applied change, a scheduled cancellation and the policy ending; approve and decline (permissions, stale, own policy refused, double submit, audit, notify, email); confirm with the loading for annual charge, annual refund and monthly instalments, top-up through the webhook; approval expiry; the approval survives a closed dialog, `PRICE_CHANGED` and an expired top-up; a two-rule change confirms without re-referring; a later change on a loaded policy prices both sides with the loading; replacing the approved car or removing the approved driver clears its approvals and drops the loading when none are left; a bigger figure refers again; renewal copies live approvals with remapped subjects and the loading; purchase of a 6.11-approved quote writes its approval and the backfill script is idempotent; the queue unions both types with exact keyset paging and the held-cover filter; 6.11's quote readers ignore change decisions; the constraint suite for the new checks and index.
25. **Browser:** the dialog's Send for review state; the waiting, approved, declined and stale cards; the queue's Type filter and change rows; the change page; Approve disabled for `vehicle_not_rated`.
26. **E2E** (`e2e/referred-changes.spec.ts`, in `e2e.yml`): an annual car customer replaces their car with the group-47 Mercedes-AMG A 45 S → Send for review → a fresh staff account (6.10's recipe) approves at +20% → the customer confirms, pays the top-up in embedded Checkout (Stripe test card, 5.6b's local recipe) → the policy shows the new car, and its next change prices without referring.

### Figma

27. **Designed in Figma first** *(my call, as 6.11: the change page and the policy-page cards are new screens)*, reusing 6.11's console frames and 6.3b's dialogs: the queue with the Type filter and a change row; the change page (waiting, approved, declined, `vehicle_not_rated`); the change dialog's Send for review state; the policy page's waiting, approved, declined and stale cards (web and phone). Brief: [11b-figma-brief.md](11b-figma-brief.md). Drawn 8 Dec 2026 on High Fidelity Wireframes (`32:15957`) beside the 6.11 frames; handoff note `386:24364`.

| Frame | Node |
|---|---|
| Referrals · Waiting with changes (web / mobile) | `386:19741` / `386:19970` |
| Referrals · Type select open / Policy changes only | `386:20144` / `386:20388` |
| Change · Waiting (web / mobile) | `386:20599` / `386:20741` |
| Change · Policy already loaded / Approved +20% | `386:20858` / `386:20987` |
| Change · Declined / Car can’t be priced / No longer waiting | `386:21129` / `386:21272` / `386:21424` |
| Approve change · Loading +20% (web / mobile) / Monthly | `386:21621` / `386:21762` / `386:21879` |
| Policy page · Waiting card (web / mobile) | `386:22020` / `386:22251` |
| Policy page · Approved card (web / mobile) | `386:22492` / `386:22651` |
| Policy page · Declined card / Stale notice | `386:22896` / `386:23051` |
| Change car dialog · Needs review (web / mobile) | `386:23447` / `386:23765` |
| Change car dialog · Confirm approved change | `386:24062` |

## Left to the builder

- How `eligibility()` lists every referring rule while `priceQuote()` keeps its first-hit result for the reason code.
- The queue's union query (two selects and a merge, or a view) as long as the keyset stays exact.
- Where expiry is applied (on read in the policy page, the queue and confirm, or the daily job).
- The one-line change summary per kind, shared by the queue, page, card and email.

## Notes from the build

- **Where the code is:**
  - Rating: `carHits` / `homeHits` / `businessHits` list every rule a risk trips with its figure (`src/features/rating/eligibility.ts`); `priceQuote()` takes `approvals` (`AcceptedHit[]`) and exports `ratingHits` (`price-quote.ts`).
  - Data: migration `0037_referred_changes.sql` (with the `policy_approvals_guard` trigger); approvals in `src/server/data/policy-approval-rows.ts`; the queue's change rows, a change's context and its price as approved in `change-referral-rows.ts`; the staff reads and the decide write in `change-referrals.ts`; `staffListQueue` (quotes and changes merged) in `referrals.ts`; the held-cover filter (`heldCoverSql`), `boughtItemApprovals`, `carryApprovals` and `backfillApprovals` in `referral-rows.ts`; the policy page's `changes.review` in `policies.ts`.
  - Writes: `sendMyChangeForReview`, `withdrawMyChange`, `priceMyApprovedChange` in `src/server/policy-changes/writes.ts`; `underwritingFor`, `applyApprovals` and `expireApproval` in `approved.ts`; stale withdrawal in `apply.ts` (`withdrawStale`) and `cancel.ts`.
  - UI: Send for review in `ChangeDialog.tsx`; `WaitingChangeCard.tsx` and `ConfirmApprovedDialog.tsx` (the policy page); `ChangeReferralPage.tsx` and the queue's Type filter and change rows (`ReferralQueue.tsx`); route `/staff/referrals/change/$id`.
  - Script: `vp run db:backfill-approvals` (`scripts/backfill-approvals.ts`, through Vite's module runner like `db:seed`).
  - Tests: `review.int.test.ts`, `approved.int.test.ts`, `change-referrals.int.test.ts`, `policy-approval-rows.int.test.ts`, `renewals/approvals.int.test.ts`, the browser tests beside each page, `e2e/referred-changes.spec.ts`.
- **Changed from the spec, or settled while building:**
  - **A driver accepted for their age stays accepted at any age** (`approved_figure` null for `driver_age`). With a figure, every renewal and any change after a birthday would refer again. A driver who wasn't approved still refers at the line.
  - **Past claims and the premium maximum are on the whole policy** (a new subject, `policy`), so swapping the car doesn't clear a past-claims approval. The premium maximum is approved only up to the premium the handler priced (checkpoint review 1), and only when it's what still stands once the other rules are accepted.
  - **A driver being added** is approved under `subject_key = 'new'` until the change applies; then a live copy on the driver's row replaces it (the guard trigger allows no re-keying).
  - **A home's or business's subject key is the policy's quote item**, not the `properties` row (both are one per item).
  - **The snapshot carries `underwriting` only while there's a loading**, as an optional field on v2, not a v3, so 0027's backfill check stays exact.
  - **Decisions on changes have their own audit actions** (`referral.change_viewed`, `referral.change_approved`, `referral.change_declined`, entity `policy_change`): an action has one entity type. Customer side: `policy.change_referred`, `policy.change_withdrawn`.
  - **A stale decision is reported, not refused**: `staffDecideChangeReferral` withdraws the change and returns `withdrawn`, since a refusal would roll the withdrawal back.
  - **A new rule at Confirm** (say the catalogue re-bands the car above the approved group) abandons the approval (`referred_again`) and offers Send for review again.
  - **The queue's held-cover filter matches in SQL** on the same registration, or the same address line and postcode; 6.1c's model-only match isn't made. The test factory's referrals now get a registration of their own.
  - **6.11's quote-only `staffListReferrals` stays as it was**; the page reads the merged `staffListQueue`.
  - **The seed** gives policies bought from an approved referral their approval (SQL after the inserts; driver rules left out). No waiting changes are seeded.
  - **The pricing box's "Working out your price…"** now uses the primary text colour: `--fg-2` measured 4.32:1 on the sunken box, which axe caught in 6.3b's home spec.
- **From the reviews:** a confirm or a paid top-up on an approval withdrawn or expired since it was priced is refused or refunded (`approval_gone`); an expired approval frees its place when the change is sent again, and the policy page says it wasn't confirmed in time; Withdraw on an approved change asks first; a lapsed or ended policy's waiting change leaves the queue, the badge and the page (filtered when read; there's no one lapse hook to withdraw it from); the quote referral page for cover the customer now holds says so and can't be decided (decision 18); the decide and the approved price lock the policy before the change, as `changePolicy` does.
- **Migration 0037 on `dev`:** applied by Damion, 9 Dec 2026. `vp run db:backfill-approvals` is still to run, on `dev` and on `prod` after the release.

## Commit message

`feat: send a referred policy change for review, a handler approves it with a loading or declines it in the referral queue, and the customer confirms and pays, with the loading kept for later changes and the renewal`
