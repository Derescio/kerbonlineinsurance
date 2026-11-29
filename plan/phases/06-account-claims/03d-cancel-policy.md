# 6.3d Cancel policy

**Status:** done (spec approved by Damion, 28 Nov 2026; E2E passed on `dev`, 29 Nov 2026; Damion's manual check passed, 29 Nov 2026)
**Phase:** 06-account-claims

## Goal

A customer can cancel a car or home policy from its page. They choose a reason and the day their cover ends, see the refund before confirming, and can undo a cancellation until that day. When the day comes, the policy is `cancelled`, the money is settled in Stripe, and a `policy_versions` row, an audit row and an email are written.

**Why:** Damion added 6.3d on 23 Nov 2026, so the "Cancel policy" card drawn in Figma works, and so the data video (Phase 9) has cancellations and retention to show beside renewals (6.3e).

## What exists already

- **6.3b and 6.3c's change path** ([03b-policy-changes.md](03b-policy-changes.md), [03c-car-and-home-changes.md](03c-car-and-home-changes.md)):
  - `PolicyChangeRequest` ([request.ts](../../../src/features/policy-changes/request.ts)).
  - Eligibility ([eligibility.ts](../../../src/server/policy-changes/eligibility.ts)).
  - Pro-rata maths ([price.ts](../../../src/server/policy-changes/price.ts), 6.3b decision 5, where `ends_on` is the last day of cover).
  - `changePolicy` with its audit and email ([apply.ts](../../../src/server/policy-changes/apply.ts)).
  - Stripe settlement ([settle.ts](../../../src/server/policy-changes/settle.ts)): refunds across the purchase's and top-ups' payment intents, and moving a subscription's instalments with a new active price (6.3c's fix).
  - The server functions ([writes.ts](../../../src/server/policy-changes/writes.ts)).
  - `policy_changes.status` is one of `priced`, `awaiting_payment`, `applied`, `failed`, `abandoned` and `refused`.
- **Cancelling today happens only for unpaid lapses** (5.6b, [lapse.ts](../../../src/server/payments/lapse.ts)):
  - The daily job `payments.lapsed_cancellations` cancels a policy lapsed for 30 days. It calls `subscriptions.cancel(id, { prorate: false, invoice_now: false })`, writes the `policy.cancelled_unpaid` audit row and sends the `policy_cancelled_unpaid` email.
  - Later instalments are left `scheduled` and never taken.
  - `policies.status` is `active`, `cancelled` or `lapsed`. A check keeps `cancelled_at` set exactly when the status is `cancelled`.
- **The daily jobs** ([daily.ts](../../../src/server/jobs/daily.ts)) run once per UTC day in the `DAILY_JOBS` order. Each one is safe to run twice.
- **Documents** ([response.tsx](../../../src/server/documents/response.tsx)): the certificate and schedule are only served for an `active` policy whose `ends_on` hasn't passed. The page's dates card already has a "Cancelled {day}" state (`DatesStat` in [PolicyDetailPage.tsx](../../../src/features/account/PolicyDetailPage.tsx)).
- **Bundles:**
  - A bundle's car and home are two policies on one quote, bought with one payment. Monthly, that's one Stripe subscription for both.
  - 6.1b's multi-policy saving is only checked when a new quote is priced, so cancelling one policy never re-prices the other.
- **`claims`** exists in the schema (4.2), though no claim can be made until 6.4.
- **Figma:** `07 · Dialog – Cancel policy` (`183:4409`, Account · Policy):
  - A warning: "Driving without insurance is illegal. Make sure you have new cover from the day this ends, or that the car is declared off the road (SORN)."
  - "Why are you cancelling?" with "Choose a reason".
  - "End my cover on" with a date field.
  - A grey box: "Refund for unused cover £0.00 / You pay monthly, so your last payment on 1 Oct covers you until 31 Oct."
  - The buttons "Keep my policy" and "Cancel policy" (red).
  - Nothing else is drawn: no home version, no cooling-off version, no scheduled state on the page.

## Decisions

1. **A cancellation is a 6.3b policy change** (Damion chose approach 1, 27 Nov 2026).
   - It's a new `cancellation` kind on `PolicyChangeRequest`, `{ kind: "cancellation", reason, endsOn }`, priced by `priceMyPolicyChange` and confirmed by `confirmMyPolicyChange`, with the same idempotency key, audit and email plumbing.
   - Building it on `policies` columns was rejected, because it would rebuild refunds, bundles and versions outside the tested path. So was Stripe's `cancel_at`, which only covers a monthly policy alone on its subscription.
   - A migration widens `policy_changes_kind_check` and `policy_changes_status_check` (decision 5's new statuses).

2. **The customer picks the end date** (Damion chose option A, 27 Nov 2026).
   - **Annual:** any day from today to `ends_on`. A policy that hasn't started yet can only be cancelled before it starts, with a full refund, and the date is fixed as in cooling-off. *(my call, from the builder check: otherwise the pro-rata formula refunds more than was paid)*
   - **Monthly:** the last day of a month already paid for, or of a later month. The date field offers only those days, and the earliest is the default, as Figma shows ("your last payment on 1 Oct covers you until 31 Oct"). Each month's last day is the day before the next instalment's `due_on`. *(my call: a month taken is never split, so monthly has no refund after cooling-off)*
   - **Cover ends at the end of the chosen day,** London time. The chosen date is the policy's last day of cover, just as `ends_on` is.
   - **Cooling-off overrides the date:** see decision 3.

3. **Cooling-off: 14 days from the purchase, with a full refund.**
   - The window runs from the London day the policy was bought (`policies.created_at`) to the end of the 14th day after it. *(my call: counted from purchase, not from `starts_on`, because the purchase is when the documents arrive)*
   - A cancellation confirmed in the window ends the cover **at once**, or before it starts if `starts_on` is still to come. It's applied in Confirm's request with `cancelled_at` = now, and the full refund goes back straight away. The date field is fixed to today, and the box says "You're in your 14-day cooling-off period, so we'll refund everything you've paid."
   - **Everything paid** means every payment taken for the policy, including top-ups and monthly instalments, less refunds already made. In a bundle, it's the policy's share (decision 8).
   - There's no admin fee, as in 6.3b.

4. **After cooling-off, an annual policy is refunded for the unused days.**
   - The refund is `round(current annual price with IPT × days after the end date ÷ term days)`. The current annual price is the policy's own, after any 6.3b or 6.3c changes. Term days are counted the 6.3b way.
   - It's refunded through 6.3b's refund path, newest payment first.
   - Monthly gets £0 and no further instalments (decision 2).
   - **A policy with a claim gets no refund,** in or out of cooling-off. That means any `claims` row for the policy except a `draft`. *(my call: the usual insurer rule; it can't trigger until 6.4, but it's written now so 6.4 doesn't have to change the refund maths)*

5. **A cancellation dated after today is scheduled, and can be undone.**
   - Confirming writes the `policy_changes` row with the new status `scheduled`. The policy stays `active`, and no money moves yet.
   - **Outside cooling-off, "today" is scheduled too.** Cover runs to midnight, so the policy stays `active` (certificate included) until the job applies it the next morning. Only a cooling-off cancellation is applied in the request (decision 3). *(my call, from the builder check: no policy is ever `cancelled` while its cover is still running)*
   - **The page** shows the dates card as "Ends {day}" in the warning tone, with "Keep my policy", in place of "Renews". The "Make a change" cards are replaced by one line: "Your policy ends on {day}. Keep your policy to make changes." Other changes are refused on the server too.
   - **"Keep my policy"** marks the row `withdrawn` (the other new status), writes audit and sends an email. Nothing moves in Stripe.
   - **A new daily job, `policies.scheduled_cancellations`,** runs after `payments.lapsed_cancellations`. It applies every `scheduled` row whose end date has passed.
   - **Applying** sets the policy `cancelled`, with `cancelled_at` at midnight London time after the end date, so cover stops at the end of that day. It writes version n+1, settles Stripe (decision 6), writes audit, sends the email, and marks the row `applied`.
   - **If the policy lapses or ends before the day,** the job marks the row `withdrawn` and does nothing else. A lapse cancels by its own 5.6b path.
   - **6.3e Renewal** must not renew a policy with a `scheduled` cancellation.

6. **What happens in Stripe when it's applied:**
   - **Annual:** the refund, if more than £0.
   - **Monthly, with no other active or lapsed policy on its subscription** (alone, or the other policy in the bundle is already cancelled): `subscriptions.cancel(id, { prorate: false, invoice_now: false })`, as 5.6b does. Later instalments are left `scheduled` and never taken. *(my call: the same as an unpaid cancellation, which the payments reads already ignore once the policy isn't active)* The policy is set `cancelled` in the same transaction, before Stripe's `customer.subscription.deleted` arrives. That webhook's `cancelSubscriptionPolicies` then finds no active or lapsed policy, so it changes nothing and sends no email (a test pins it). A lapsed sibling keeps the subscription alive, since it can still resume; the bundle path below applies instead.
   - **Monthly, in a bundle:** the subscription carries on for the other policy. Its remaining instalments and price drop by this policy's share, through 6.3b's instalment move with a difference of minus this policy's annual price with IPT. The new price is a fresh active price, as in 6.3c's fix.
   - **Cooling-off:** a refund of everything paid (decision 3). A monthly subscription is cancelled, or for a bundle moved, as above.

7. **Reasons** are a fixed list of codes, stored on the request and in the version snapshot:
   - `sold_or_moved` ("I've sold the car" for car, "I'm moving house" for home)
   - `cheaper_elsewhere` ("I found cheaper cover")
   - `no_longer_needed` ("I don't need it any more")
   - `unhappy` ("I'm not happy with Kerb")
   - `other` ("Something else")

   There's no free text, so nothing personal is stored. *(my call: the codes are what the data video can count)*

8. **Bundles:**
   - Cancelling one policy leaves the other active, at the same premium and with its saving, until renewal (the phase row).
   - **The cancelled policy's share** of a shared payment is its own annual price with IPT, as 6.3c prices a bundled policy, divided by the quote's total.
   - Each policy is cancelled on its own. There's no "cancel both" button: cancelling the second is a second cancellation.

9. **Copy by product:**
   - **Car** keeps Figma's SORN warning.
   - **Home** gets an info box in its place: "Your home won't be insured from the day after this. If you're moving, you'll need cover for your new home."

10. **Snapshot and versions:** the applied cancellation writes version n+1 with `status: "cancelled"`, the reason and the end date. `PolicySnapshotV2` gains an optional `cancellation` part; readers treat it as absent on older rows. *(my call: no snapshot v3, since nothing existing changes shape)*

11. **Audit:** `policy.cancellation_scheduled`, `policy.cancellation_withdrawn` and `policy.cancelled`. Each records the reason code, the end date and the refund in pence, with no names.

12. **Emails, each through the jobs queue:**
    - `cancellation_scheduled`: "Your policy will end on {day}", with the refund due then.
    - `cancellation_withdrawn`: "Your policy will carry on".
    - `policy_cancelled`: "Your policy has ended", with the refund and when it reaches the card (5–10 working days).
    - A cooling-off cancellation sends only `policy_cancelled`.

13. **Documents and the page after it's cancelled:**
    - The certificate and schedule stop being served (6.2's rule already does this).
    - The dates card shows "Cancelled {end date}". *(my call: the last day of cover, not `cancelled_at`'s day, since that's the date the customer chose)*
    - The policy stays in the list with a "Cancelled" badge, and Make a change is hidden.
    - While a cancellation is scheduled, the certificate is still served, because the cover is real until then.

14. **Who can cancel online:** an `active` car or home policy that hasn't ended and has no `scheduled` cancellation. A monthly policy with an owed instalment is refused, as every 6.3b change is (Damion, 28 Nov 2026): the dialog says "You have a payment due. Pay it in Manage payments, then you can cancel." with a link to `/account/billing`. Otherwise cancelling would write the debt off, since nothing chases a cancelled policy's open invoice. "Owed" means failed and not voided (6.3c's fix). Business policies aren't sold.

## In scope

- The Cancel policy card on the car and home policy pages, and the dialog with reason, end date and the refund line.
- The cooling-off and pro-rata refunds, and monthly ending at a paid-through date.
- The scheduled state on the page, with Keep my policy.
- The daily job, the Stripe settlement for annual, monthly and bundle policies, the version row, audit and the three emails.
- Migration 0029 for the kind and status checks.

## Out of scope

- Cancelling both policies in a bundle at once.
- Re-pricing the other policy in a bundle (until renewal, 6.3e).
- Refusing a cancellation because of a claim. A claim only stops the refund (decision 4).
- Staff cancelling a policy (6.10 onwards).
- Kerbie cancelling (7.5): it could call the same server functions later.
- Figma frames for the home dialog, cooling-off and scheduled states. They follow decisions 3, 5 and 9 using existing components, unless Damion draws them first.

## Tests

| Layer | What |
|---|---|
| Unit | Cooling-off window edges: the purchase day, the 14th day, the 15th, and a policy not yet started. Annual refund pro-rata, including a leap year, the last day of cover (£0) and a claim (£0). Monthly end-date options from the instalment rows. The bundle share. Email lines |
| Integration | Price and confirm a cancellation for today (applied at once) and for a later day (scheduled, policy still `active`). Withdraw it. The job applies a due row and leaves others. A lapse before the day withdraws the row. Other changes are refused while one is scheduled. Version n+1 has the cancellation part, and audit has no names. Migration checks accept the new kind and statuses. The documents route refuses a cancelled policy |
| Integration (Stripe fake) | Annual refund, newest payment first. Cooling-off refunds everything, including monthly instalments. Monthly alone: the subscription is cancelled. Monthly bundle: the instalments drop by the policy's share on a new active price, and the other policy is untouched |
| Component | The dialog for car (SORN warning) and home (info box). The reason is required. Cooling-off fixes the date. Monthly offers only month-end days. The refund line. The scheduled state on the page, and Keep my policy |
| E2E | Annual customer in cooling-off cancels → full refund toast → the page says Cancelled. Monthly customer schedules a cancellation → the page shows "Ends {day}" → Keep my policy → it renews again. axe on the dialog at 390, 768 and 1440px |

## Done when

- A customer can cancel a car or home policy, see the refund first, and undo a scheduled cancellation. The policy ends on the chosen day, with the money settled in Stripe.
- Every applied cancellation writes a version row, audit and an email.
- The tests above pass in `ci`.
- Preview manual check by Damion, run locally with `stripe listen` for the Stripe parts. To run the daily job, call the cron route locally.

## Notes for the plan

- `refundablePaymentIntents` returns instalment 1's payment and the top-ups. A second monthly instalment is due a month after purchase, so it can't fall inside cooling-off; a test pins that assumption rather than extending the function.

## Notes from the build

- **Where the code is:**
  - `cancellation.ts` is the pure maths: cooling-off, end days, the refund and the dialog's line.
  - `cancel.ts` quotes, schedules, withdraws and applies a cancellation, and holds the daily job, `runScheduledCancellations`.
  - `settle.ts` gains `settleCancellation`.
  - `CancelPolicyDialog.tsx` is the dialog. It reuses `ChangeDialog`, which gains `backLabel`, `ready` and a `price` renderer.
- **Migration 0029** only widens the kind and status checks. Damion applied it to `dev` on 29 Nov 2026; `prod` gets it with the release.
- **A cancellation isn't a `ResolvedChange`.** `resolveChange` refuses it, so `changePolicy` and its switches never see one. The price and confirm branches in `writes.ts` handle it first.
- **`PolicyChanges`** gains `cancellation`, `owed`, `coolingOff` and `endDays`. With these the dialog opens on the right date control before its first price.
- **Calls made in the build:**
  - The dialog prices on open with reason `other` until a reason is chosen. Cancel policy stays disabled until then, and choosing one prices again.
  - With an instalment owed, the grid shows only the Cancel policy card, and its dialog says to pay first.
  - A cancellation refund goes back to the top-ups first, newest first, then to the purchase.
  - The refund is capped at what was paid for the policy.
  - A bundle's shared payment is split by the premiums it was paid at, each policy's version 1, not today's. Found in Damion's manual check: a bundled home upgraded to Plus after purchase was refunded £516.00 instead of £446.81, because its upgrade was counted in the split and again as its top-up.
  - The daily job quotes as of the last day of cover. It keeps a monthly end day even after Stripe has taken the next instalment (found in the final review). The applied row records the refund the job made, which can differ from Confirm's (seen in Damion's manual check).
  - Cancelling is refused on a policy's last day, as every other change is.
  - The emails use ’, as the other emails do.
- **Fixed from Damion's manual check (29 Nov 2026, localhost with `stripe listen`):**
  - A bundled policy upgraded after purchase was refunded its upgrade twice (£516.00 instead of £446.81). A bundle's payment is now split by the premiums it was paid at.
  - A monthly bundle's remaining instalments dropped by the cancelled policy's year spread over the months left, so the car went on paying £4.50 a month too little. They now drop by its share of one instalment, the same share its first payment refunded.
  - After a bundle's home is cancelled, the car's "Per month" is the instalment still to be taken, and "Car and home together" shows only while both are live. The Overview names the car's own share of the saving ("You save £X a year on your car").
  - An applied cancellation records the refund the job made, not the one quoted at Confirm.
  - Every change dialog shows a spinner where the price or refund will be.
  - Dates say "Sep", not en-GB's "Sept".
  - The bundle journey's copy: "Bundle and save: get a home quote" on the home offer, and "Continue to pay" for a customer already signed in.
- **Left for later (final review):**
  - Two cancels confirmed at the same instant on one monthly bundle could both shrink the subscription. It isn't locked against.
  - A monthly cooling-off refund assumes instalment 2 hasn't been taken (the spec's note).

## Sources

- Phase row 6.3d ([phase.md](phase.md)), Damion, 23 Nov 2026.
- Figma `183:4409`.
- 6.3b decision 5 (pro-rata), 5.6b decision 8 (lapses), 6.1b (multi-policy saving).
