# 6.4 Claims overview + incident step

**Status:** done (spec approved by Damion, 30 Nov 2026; E2E passed locally on `dev`, 30 Nov 2026; Damion's manual check passed on the preview, 30 Nov 2026)
**Phase:** 06-account-claims

## Goal

A customer with a car or home policy can start a claim. The new Claims tab opens a Claims centre with their policies, any claims in progress, "Before you start" and past claims. Step 1 picks the policy and what happened, which saves the claim as a `draft`. Step 2 records when, where and how it happened, the chips, the police details and the other parties. "Save and exit" works from step 1 on, and a draft can be picked up again from the Claims centre or the policy page.

**Why:** it's the first part of the phase's payoff shot: file a claim, then watch it appear on the dashboard and in the tracker. 6.5 adds damage, review and submit, and 6.6 adds the tracker. "Start a claim" on the policy page, hidden since 6.2, goes live here. Home is included (Damion, 30 Nov 2026), so every policy page's button works and the data video gets claims for both products.

## What exists already

- **Tables from 4.2** ([claims.ts](../../../src/server/db/schema/claims.ts)):
  - `claims` with status `draft` → `received` → `assessing` → …, a `KRB-C-NNNNN` reference, the incident fields (nullable while `draft`, enforced by `claims_submitted_check`), car chips `other_vehicle_involved`, `rear_ended` and `injuries`, `police_attended` + `police_reference`, and `version`.
  - `claim_third_parties`: name, registration, insurer, policy number, phone, with at least one filled in.
  - `incidentTypes` = `collision`, `theft`, `glass`, `other` ([values.ts](../../../src/server/db/schema/values.ts)), checked by `claims_incident_type_check`.
- **Reads from 4.5** ([data/claims.ts](../../../src/server/data/claims.ts)): `listMyClaims` and `getMyClaim`, scoped to the session's customer. There are no customer writes yet.
- **Rules already waiting on claims:**
  - 6.3d: any non-draft claim stops a cancellation refund.
  - 6.3e: any non-draft claim stops no-claims growing.
  - 4.9: an open claim holds back account closure (`openClaimReference`).
- **Seed** ([builders.ts](../../../scripts/seed/builders.ts)): claims at every status, with references in the `KRB-C-9NNNN` range. Home claims are given `other` or `theft`.
- **Shell** ([AccountShell.tsx](../../../src/features/account/AccountShell.tsx)): Overview · Policies · Documents. The account Figma (`177:2850`) draws Overview · Policies · Claims · Documents.
- **Figma:** Claims – Web (`37:29813`): the Claims centre (step 1 of the journey), "What do you need to claim for?" and "Tell us what happened". All car, one policy.

## Decisions

1. **Car and home in this slice** (Damion, 30 Nov 2026). The two products share one journey. Incident types, chips and copy change with the policy's product.

2. **Typed columns per product** (Damion chose option 1, 30 Nov 2026). Rejected: one JSON "circumstances" field. It would drop car's typed columns, and it makes the data-video queries harder to read.
   - **Incident types.** `incidentTypes` gains `escape_of_water`, `fire`, `storm` and `accidental_damage`. Home reuses `theft` (shown as "Burglary or theft") and `other`.
     - Car offers collision, theft, glass and other.
     - Home offers escape of water, fire, burglary or theft, storm, accidental damage and something else.
   - **Home's chips** are new boolean columns, not null, default false:
     - `someone_else_responsible` ("Someone else caused it")
     - `home_uninhabitable` ("I can't live in my home")
     - `emergency_repairs_done` ("I've had emergency repairs done")
   - **Products and types.** A check constraint can't see the policy's product, so the server refuses an incident type or chip that doesn't belong to the policy's product. The product's lists live in one module, `src/features/claims/incident.ts`, which both the page and the server use.
   - **Police.** `police_attended` and `police_reference` serve both products. Car's label is "The police attended" and home's is "I've reported it to the police". The reference is optional either way.
   - **Migration 0031:** widens `claims_incident_type_check` and adds the three columns and decision 4's partial unique index. Existing home claims stay valid.

3. **Each step has its own page, keyed by the draft's reference** (Damion, 30 Nov 2026).
   - `/account/claims`: the Claims centre.
   - `/account/claims/new`, optionally with `?policy=KRB-NNNNNN`: step 1.
   - `/account/claims/$reference/incident`: step 1 again, to change a draft's type.
   - `/account/claims/$reference/what-happened`: step 2.
   - A reference that isn't the customer's own draft gives the account 404. A submitted claim's steps redirect to the Claims centre (6.6 gives it a page).
   - A two-step stepper matches Figma's: "What happened", then "Details". 6.5 adds its steps to the same stepper.

4. **One draft per policy.** *(my call: a customer who leaves and comes back shouldn't find two half-claims)*
   - It's enforced by a partial unique index on `claims (policy_id) where status = 'draft'`.
   - Starting a claim on a policy with a draft opens that draft at step 2, or at step 1 if it has no type yet.
   - The migration first deletes any older drafts on a policy that has more than one, keeping the newest. Previews and the seed may already hold duplicates (the unique-index lesson from 0018).

5. **Which policies can be claimed on.** *(my call)*
   - Policies whose cover has started and not ended: `active`, including one with a scheduled cancellation (6.3d).
   - Cancelled, lapsed and expired policies, and policies that haven't started yet, aren't offered. The Claims centre says "To claim on a policy that has ended, call us." (there is no phone number in the app, so none is given). Late claims are a staff job, out of scope.
   - The policy page shows "Start a claim" only when its policy qualifies. This keeps 6.2's rule that nothing leads nowhere.

6. **Step 1, "What do you need to claim for?"**
   - From the Claims tab with more than one eligible policy, a "Which policy?" choice comes first: radio cards with the plate and car, or the address. From a policy page, or with only one policy, it's skipped and the policy is shown as a line with "Change".
   - The incident types are radio cards with icons, as Figma draws them.
   - **Continue** creates the draft if there isn't one, or saves the new type, then goes to step 2. **Save and exit** does the same and returns to the Claims centre. The draft is created only on this first save, not when the page is merely opened.
   - Changing the type on a draft clears any chips that no longer apply.
   - **The reference** is `KRB-C-` plus a random number from 00000 to 89999, retried on a clash inside the transaction, the same way `insertPolicy` draws policy references. The seed keeps the 9 range.

7. **Step 2, "Tell us what happened".**
   - **Date and time:**
     - The date is required, and must be on or after the policy's `starts_on` and on or before today and the policy's `ends_on`, in London time.
     - The time is optional, rounded to the quarter hour, and stored as `incident_at` in London time. Without a time it's stored at 12:00 London time. *(my call: a missing time is common, and the column is a timestamp)*
   - **Where:** required free text of up to 200 characters. For home it's filled in with the policy's address, and the customer can change it.
   - **Description:** required, up to 2,000 characters, with a counter. The database already checks the limit.
   - **Chips** are toggle chips: car shows rear-ended, another vehicle involved and injuries; home shows decision 2's three.
   - **Police:** a toggle, and when it's on, an optional reference of up to 40 characters.
   - **Other parties:**
     - Shown when car's "another vehicle involved" or home's "someone else caused it" is on.
     - Up to 3 parties, each with at least one field filled in, matching the table's check.
     - Car asks for name, registration, insurer, policy number and phone. Home leaves out registration.
     - Turning the chip off removes the parties when the step is saved.
   - **Continue** validates every required field. **Save and exit** saves whatever is there, valid or not, as long as each field passes its own format check (lengths, the date range).
   - Until 6.5 ships, **Continue** saves, returns to the Claims centre and shows "Claim saved. You'll add photos and send it in the next step", and the draft card's button says "Continue your claim". 6.5 points Continue at its own step. *(my call: nothing leads nowhere)*

8. **Saving is safe in two tabs.**
   - Each save sends the draft's `version`, bumps it, and is refused when the version is stale, with "This claim was changed in another tab. Reload to see the latest".
   - Each save also has an idempotency key, as 6.3's writes do.
   - Writes are customer-scoped by the composite key: a claim's `customer_id` must be the session's.

9. **The Claims centre** (`/account/claims`), following Figma step 1:
   - **Your claims in progress:**
     - Each draft is a card with the policy, the type, "Started {date}", "Continue your claim" and a quiet "Delete draft", which asks first.
     - Submitted claims that aren't finished (`received`, `assessing` or `approved`) show as rows with their reference and status chip. They aren't links until 6.6 (only the seed has them before 6.5).
   - **Start a new claim:** a button that goes to step 1.
   - **Before you start:** static content, with "If anyone is hurt or in danger, call 999 first" at the top (competitors note 7), then what to have to hand, by product.
   - **Past claims:** `declined` and `settled` rows with reference, date, type and status. They aren't links until 6.6.
   - **With no eligible policy,** "Start a new claim" is replaced by decision 5's line.
   - **Deleting a draft** removes the row, and its third parties cascade with it.

10. **Nav:** the Claims tab goes between Policies and Documents, as the account Figma draws it. The dashboard's Open claims stat and the bell stay with 6.6.

11. **No audit and no email for drafts.** *(my call)* A draft is the customer's own unfinished form. The audit row, the first `claim_events` row, the email and the `claim.opened` product event all come at submit (6.5). The Claims centre and steps send `private, no-store`, as the other account pages do.

12. **Home has no Figma frames.** Home's step 1 and step 2 follow the car frames with home's types, chips and copy, using existing components, unless Damion draws them first.

## In scope

- The Claims tab and Claims centre.
- Steps 1 and 2 for car and home, with Save and exit, and deleting a draft.
- "Start a claim" on eligible policy pages.
- The customer write functions (create draft, save step 1, save step 2, delete draft), joined to the 4.5 permission suite.
- Migration 0031, and the new columns in `data-contract.ts`. Third-party rows stay dropped, as now.
- **Seed:** home claims use the new home types, weighted toward escape of water and accidental damage, with matching descriptions, amounts and home chips. Changing the seed means rebuilding `dev` ([dev-database.md](../../dev-database.md) B), which is Damion's step.

## Out of scope

- Damage photos, documents, review, declaration and submit (6.5).
- The claim page, tracker, messages, the dashboard's Open claims stat and the bell (6.6).
- Claims on ended policies, and staff seeing or handling drafts (6.10 decides).
- Kerbie starting a claim (Phase 7).
- Figma frames for home (decision 12).

## Tests

| Layer | What |
|---|---|
| Unit | `incident.ts`: each product's types and chips; a car type or chip on home is refused and the reverse; changing type clears the other product's chips. Incident date bounds: `starts_on`, today, `ends_on`, London midnight. Reference draws stay below 90000 |
| Integration | Create a draft on an eligible policy; refused on another customer's policy, a lapsed, cancelled or not-yet-started policy. A second start opens the same draft. Save step 2 with third parties, then turn the chip off and they're gone. A stale `version` is refused. A double save with one idempotency key saves once. Delete removes the draft and its parties, and can't delete a submitted claim. Migration 0031: the new types and columns are accepted, and a duplicate draft is deduped before the index. The permission suite covers the new writes |
| Component | Step 1: the policy choice shows only with more than one eligible policy; types change with the product. Step 2: required fields on Continue, not on Save and exit; the 2,000-character counter; the chips per product; other parties appear with the chip, up to 3, with no registration for home. The Claims centre with drafts, open and past claims, and with no eligible policy |
| E2E | Car: policy page → Start a claim → collision → Save and exit → Claims centre shows the draft → Continue → fill step 2 with another vehicle → Continue → back on the Claims centre with the saved message. Home: Claims tab → choose the home policy → escape of water → step 2 → saved. axe on both steps and the Claims centre at 390, 768 and 1440px |

## Done when

- A customer can start, save, resume and delete a car or home claim draft through steps 1 and 2. "Start a claim" and the Claims tab work wherever they show.
- The tests above pass in `ci`.
- Preview manual check by Damion, after `dev` has migration 0031 (previews never migrate).

## Notes for the plan

- Check whether `openClaimReference` (account closure) counts drafts. It shouldn't: a draft isn't a claim yet.
- The write functions are customer writes. Follow 6.3's pattern for the idempotency key and `private, no-store`, not `defineRead`'s.

## Notes from the build

- **Where the code is:**
  - `src/features/claims/incident.ts` holds each product's types, chips, labels, hints, the day bounds, London time and `claimablePolicy`. `schema.ts` holds the step inputs.
  - `src/server/data/claim-drafts.ts` holds the writes: `startMyClaim`, `saveMyClaimIncident`, `saveMyClaimDetails` and `deleteMyClaimDraft`. `getMyClaimsCentre` and `getMyClaimDraft` are in `claims.ts`.
  - The pages are `ClaimsCentre`, `IncidentStep` and `WhatHappenedStep`, with `ThirdParties` and `ClaimStepper`. The routes are `account_.claims*.tsx`.
- **Figma wins over the plan's copy** where they differ:
  - The stepper has four steps, Incident · Details · Documents · Review ("Step 1 of 4").
  - Car's types read "Collision or vehicle damage", "Theft or attempted theft", "Glass damage" and "Something else", each with a one-line hint.
  - The Claims centre's heading is "We'll help you get back on track."
  - Car's chips are short: "Rear-ended", "Another vehicle involved". "Someone was injured" stays, because Figma's "No injuries" contradicts the column.
- **No phone number exists in the app,** so "call us" has none.
- **Step 2's Continue goes back to the Claims centre** with "Claim saved…" until 6.5 adds Documents. 6.5 points `goAfterDetails` (`src/features/claims/navigation.ts`) at its step and can relabel the button "Continue to documents".
- **Step links and redirects are full page loads,** so each step reads the draft fresh.
- **A time later today is refused** on step 2 (checkpoint review).
- **Deleting a draft marks its files `deleted`** before the row goes (`files_parent_check`), and 0031's dedupe does the same. The daily cleanup purges the objects.
- **The public "Make a claim" link** (footer and landing) now goes to `/account/claims/new`. The header's "Claims" now goes to the Claims centre, `/account/claims`, so a signed-out visitor is sent to log in first. It had pointed at the Phase 3 placeholder `/claims`, which has no page (Damion's manual check, 30 Nov 2026).
- **`tsr generate` drops TanStack Start's `Register` block** from `routeTree.gen.ts`. It was re-appended by hand.
- **Added `Textarea`** to `src/components/forms`.
- **Deferred minors:**
  - Step 2's character counter gives way to the description's error message.
  - The person fieldsets are named twice.
  - A time saved without a date is dropped.
  - "Not sure" reads back as 12:00 after a reload (decision 7 stores 12:00).
  - Today with no time is stored at 12:00, which can be later than now.
  - A draft deleted in another tab gives "Something went wrong" on save, not a clearer message.
- **The E2E run caught a contrast failure:** the warning badge (amber on cream) is 4.33:1, under AA. "Draft" now uses the neutral badge. The same warning badge shows "Lapsed" on the Overview; darkening its text colour is in 6.5's row (Damion, 30 Nov 2026).
- **The E2E clicks the incident radios by role:** the clear radio sits over each pill, so clicking the text is intercepted.

## Sources

- Figma Claims – Web `37:29813`; account shell `177:2850`; policy overview `183:3507`.
- [phase.md](phase.md) row 6.4; [02-policy-detail.md](02-policy-detail.md) decision 2; [03d-cancel-policy.md](03d-cancel-policy.md) decision 4; [research/competitors.md](../../research/competitors.md) note 7.
