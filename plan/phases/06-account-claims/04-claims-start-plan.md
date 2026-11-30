# 6.4 Claims overview + incident step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer with a car or home policy starts a claim from the new Claims tab or the policy page, picks what happened (saved as a `draft`), tells us when, where and how, and can save and exit, resume or delete the draft.

**Architecture:**
- **One pure module, `src/features/claims/incident.ts`,** holds each product's incident types, chips and date bounds. The page and the server both use it, because a check constraint can't see a policy's product (spec decision 2).
- **Writes are `defineWrite`s** in `src/server/data/claim-drafts.ts`. Each one is customer-scoped, has an idempotency key and checks `version` (decision 8). **Reads** extend `src/server/data/claims.ts`.
- **One route per step,** keyed by the draft's reference (decision 3). The pages live in `src/features/claims/`.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres (drizzle-kit migrations), zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [04-claims-start.md](04-claims-start.md). Figma: Claims – Web `37:29813` (Claims centre, "What do you need to claim for?", "Tell us what happened"); account shell `177:2850`; policy overview `183:3507` ("Start a claim").

## Global Constraints

**Branch and commits:**
- Branch `slice/6.4-claims-start`, made from `staging`.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- Don't run browser tests or `vp build` while `vp dev` is running.
- Migration 0031 is never run against `dev` from this branch. Damion applies it. Then the E2E runs locally (previews never migrate).

**Dates:**
- Every day is a London ISO day (`todayIso`).
- An incident day is valid when `starts_on ≤ day ≤ min(today, ends_on)`.
- `incident_at` is the London day plus the time, or 12:00 London time when the time is blank. Times are on the quarter hour.

**Values:**
- `incidentTypes` = `collision`, `theft`, `glass`, `other`, `escape_of_water`, `fire`, `storm`, `accidental_damage`.
- Car: `collision`, `theft`, `glass`, `other`. Home: `escape_of_water`, `fire`, `theft`, `storm`, `accidental_damage`, `other`, in that order.
- Car chips: `rearEnded`, `otherVehicleInvolved`, `injuries`. Home chips: `someoneElseResponsible`, `homeUninhabitable`, `emergencyRepairsDone`.
- The third-party chip is `otherVehicleInvolved` for car and `someoneElseResponsible` for home.
- Limits:
  - Where: 1–200 characters.
  - Description: 1–2,000 characters.
  - Police reference: up to 40 characters.
  - Third parties: up to 3, each with at least one of name, registration (car only), insurer, policy number or phone; each field up to 100 characters.
- References: `KRB-C-` plus 5 digits from `00000` to `89999`, zero-padded.

**Copy, verbatim:**
- **Tab:** "Claims", between Policies and Documents.
- **Claims centre:**
  - Title "Claims centre".
  - Sections "Your claims in progress", "Before you start" and "Past claims", and the button "Start a new claim".
  - The first line of Before you start: "If anyone is hurt or in danger, call 999 first."
  - No eligible policy: "To claim on a policy that has ended, call us on {phone}."
  - A draft card: "Started {d MMM yyyy}", the buttons "Continue your claim" and "Delete draft". Delete asks "Delete this draft claim? You can't undo this." with "Delete draft" / "Keep it".
- **Step 1:**
  - Title "What do you need to claim for?". The policy choice is titled "Which policy?". The policy line has a "Change" link.
  - Car labels: "Collision", "Theft", "Glass", "Something else". Home labels: "Escape of water", "Fire", "Burglary or theft", "Storm", "Accidental damage", "Something else".
  - Each card's sub-line comes from Figma for car. For home, the implementer writes one line in the same voice.
- **Step 2:**
  - Title "Tell us what happened". The fields are "Date", "Time (optional)", "Where did it happen?" and "What happened?", with the counter "{n} / 2,000".
  - Car chips: "I was rear-ended", "Another vehicle was involved", "Someone was injured". Home chips: "Someone else caused it", "I can't live in my home", "I've had emergency repairs done".
  - Police: car "The police attended", home "I've reported it to the police". Then "Police reference (optional)".
  - Other parties: "Other people involved", "+ Add another person" (hidden at 3), "Remove".
- **Buttons:** "Continue" and "Save and exit" on both steps.
- **Toasts:**
  - After step 2's Continue: "Claim saved. You'll add photos and send it in the next step."
  - After Save and exit: "Claim saved as a draft."
  - After delete: "Draft deleted."
- **Stale version:** "This claim was changed in another tab. Reload to see the latest."
- **Other refusals:** "You can't claim on this policy online. Call us on {phone}." Use the existing phone constant that 6.3's `CANT_CHANGE_ONLINE` uses.

**No audit, no email and no `claim_events` row** for any draft write (spec decision 11). Every claims page sends `Cache-Control: private, no-store`.

## Review Focus

1. **Another customer's reference or policy:** every write and read with someone else's claim or policy gives `NOT_FOUND`, the same as a missing one. A submitted claim's reference on a step route redirects to `/account/claims`. Pinned in Task 3's integration tests and Task 4's route test.
2. **A product mismatch sent straight to the server:** `glass` on a home policy, or `homeUninhabitable: true` on a car claim, is refused even though the page never offers it. Task 3.
3. **Two tabs:** tab A saves step 2, then tab B saves with the old `version` and gets the stale message, not a silent overwrite. A retry with the same idempotency key replays and doesn't bump `version` twice. Task 3.
4. **Start a claim twice:** two starts on one policy, including at the same moment, end up with one draft. The second gets the first's reference, and the unique index's clash is caught and re-read, not shown as a 500. Task 3.
5. **Save and exit with half a form:** blank required fields save as null, but a date outside the cover or 2,001 characters is still refused with the field's message. Turning the third-party chip off and saving deletes the parties. Tasks 3 and 6.

---

### Task 0: Branch, docs commit and push

**Files:** `plan/phases/06-account-claims/04-claims-start.md`, this plan, `plan/phases/06-account-claims/phase.md` (6.4 row: link the spec, as the 6.3x rows do).

- [ ] **Step 1:** Create `slice/6.4-claims-start` from `staging`. Commit `docs(account): 6.4 claims start spec and plan`. Push with `-u`.

---

### Task 1: Incident types, chips, migration 0031

**Files:**
- Create: `src/features/claims/incident.ts`, `src/features/claims/schema.ts`, `drizzle/0031_claims_home.sql` (`vp run db:generate`, then hand-add the dedupe)
- Modify: `src/server/db/schema/values.ts`, `src/server/db/schema/claims.ts`, `src/server/db/data-contract.ts`, `src/server/data/claims.ts` (`CustomerClaimDetail` gains the three columns), `src/server/data/summaries.ts` (`claimDetailColumns`)
- Test: `src/features/claims/incident.test.ts`, `src/features/claims/schema.test.ts`, `src/server/db/claims-checks.int.test.ts` (create, or extend the constraints test)

**Interfaces:**
- Produces, from `incident.ts`:
  - `type ClaimProduct = "car" | "home"`, `type IncidentType = (typeof incidentTypes)[number]`.
  - `incidentTypesFor(product): readonly IncidentType[]`, `incidentLabel(product, type): string`.
  - `type CarChip` and `type HomeChip` (the camelCase names above), `type ChipKey = CarChip | HomeChip`, `chipsFor(product): readonly ChipKey[]`, `chipLabel(product, chip): string`, `thirdPartyChip(product): ChipKey`.
  - `policeLabel(product): string`.
  - `incidentDayBounds({ startsOn, endsOn, today }): { min: string; max: string }`.
  - `toIncidentAt(day: string, time: string | null): Date`, and its inverse `fromIncidentAt(at: Date): { day: string; time: string | null }`. A stored 12:00 reads back as time `"12:00"`. The blank time isn't kept.
- Produces, from `schema.ts` (zod; the server adds the product and bounds checks):
  - `incidentStepSchema`: `{ policyReference: string; incidentType: IncidentType }`.
  - `thirdPartySchema`: name, registration, insurerName, policyNumber, phone, all optional trimmed strings ≤ 100; refine "at least one".
  - `detailsDraftSchema`: every field optional, with format limits. `detailsSubmitSchema`: day, where and description required. Both share the shape `ClaimDetailsInput = { day?: string; time?: string | null; location?: string; description?: string; chips: Partial<Record<ChipKey, boolean>>; policeAttended: boolean; policeReference?: string | null; thirdParties: ThirdPartyInput[] }`.
- Schema: `incidentTypes` widened. `claims` gains `someoneElseResponsible`, `homeUninhabitable`, `emergencyRepairsDone` (boolean, not null, default false) and `uniqueIndex("claims_one_draft_per_policy").on(t.policyId).where(sql\`status = 'draft'\`)`.
- Data contract: keep the three new columns.

- [ ] **Step 1: Write the failing tests:**
  - `incident.test.ts`:
    - "car offers collision, theft, glass and other; home offers its six, in order"
    - "theft reads 'Burglary or theft' on home and 'Theft' on car"
    - "each product has its three chips, and its third-party chip"
    - "day bounds: starts_on to today; ends_on when cover ended before today"
    - "toIncidentAt uses London time, including across the clocks change (30 Mar 2026), and 12:00 with no time"
  - `schema.test.ts`:
    - "a draft accepts blanks but refuses 2,001 characters, a 201-character location, a 41-character police reference and 4 third parties"
    - "submit needs day, location and description"
    - "a third party with every field blank is refused"
  - `claims-checks.int.test.ts`:
    - "the incident type check accepts the home types"
    - "a second draft on one policy is refused, and a second submitted claim is not"
- [ ] **Step 2:** Run `vp test src/features/claims src/server/db`. Expected: FAIL.
- [ ] **Step 3:** Implement. Generate 0031. Before its `CREATE UNIQUE INDEX`, add a `DELETE FROM claims c USING claims d WHERE c.status = 'draft' AND d.status = 'draft' AND c.policy_id = d.policy_id AND (c.created_at, c.id) < (d.created_at, d.id);`, which keeps the newest draft. Read the generated SQL: it should contain only the check, the three columns, the delete and the index.
- [ ] **Step 4:** Run `vp check` and `vp test`. Expected: PASS, including `data-contract.test.ts`.
- [ ] **Step 5:** Commit `feat(claims): home incident types and chips, one draft per policy, migration 0031`.

---

### Task 2: Seed home claims

**Files:** Modify `scripts/seed/builders.ts` (`claim`: home types and chips, `DESCRIPTIONS`, `CLAIM_AMOUNTS`), `scripts/seed/cast.ts` (only if a cast home claim uses `other` where a home type fits). Test: `scripts/seed/generate.test.ts`.

- [ ] **Step 1: Write the failing tests** in `generate.test.ts`:
  - "home claims use only home types, and car claims only car types"
  - "no policy has more than one draft"
  - "home chips are set only on home claims"
- [ ] **Step 2:** Run `vp test scripts/seed`. Expected: FAIL.
- [ ] **Step 3:** Implement. The home weights are `escape_of_water` 4, `accidental_damage` 3, `theft` 2, `storm` 2, `fire` 1, `other` 1. Each new type gets three descriptions and an amount range in the existing style. Escape of water costs the most, and accidental damage the least. Home claims set `someoneElseResponsible` with chance 0.15, and when it's set they get a third party with no registration. `homeUninhabitable` is set with chance 0.1 for escape of water and fire only. `emergencyRepairsDone` is set with chance 0.4 for escape of water and storm. A policy that already has a draft gets no second draft.
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(seed): home claims with home incident types and chips`.

---

### Task 3: Draft writes and the Claims centre read

**Files:**
- Create: `src/server/data/claim-drafts.ts`, `src/server/data/claim-drafts.int.test.ts`
- Modify: `src/server/data/claims.ts` (new reads), `src/server/data/index.ts` (exports), `src/server/data/permissions.int.test.ts` (the new reads and writes)

**Interfaces:**
- Consumes: Task 1's `incident.ts` and `schema.ts`.
- Produces, as `defineWrite`s with `idempotent: { action }`:
  - `startMyClaim`: input `{ policyReference, incidentType }` → `{ reference: string; resumed: boolean }`.
    - It refuses (`Rejected` with the "can't claim online" copy) an ineligible policy: not the actor's, not `active`, `starts_on > today` or `ends_on < today`.
    - It refuses a type outside `incidentTypesFor(product)`.
    - With a draft already on the policy, it returns that draft's reference with `resumed: true` and leaves its type alone. A unique-index clash on `claims_one_draft_per_policy` is caught in a savepoint and re-read. A `claims_reference_unique` clash redraws, as `insertPolicy` does.
  - `saveMyClaimIncident`: `{ reference, version, incidentType }` → `{ version: number }`. It sets the type and sets the other product's chips false (a no-op for a shared type, since chips are per product).
  - `saveMyClaimDetails`: `{ reference, version, mode: "draft" | "submit", details: ClaimDetailsInput }` → `{ version: number }`.
    - It validates with the draft or submit schema, then the day against `incidentDayBounds` for the policy (a field error on `day`), then the chips against the product.
    - It replaces the third-party rows with the ones sent, or with none when the third-party chip is off.
    - It sets `police_reference` to null when `policeAttended` is false.
  - `deleteMyClaimDraft`: `{ reference }` → `{ deleted: true }`.
  - Every write finds the claim by `reference`, `customer_id` = the actor's customer and `status = 'draft'`, else `NOT_FOUND`. A stale `version` gives `Rejected` with code `STALE` and the stale copy. Each save sets `version = version + 1` and `updated_at`.
- Produces, as `defineRead`s in `claims.ts`:
  - `getMyClaimsCentre`: `{}` → `{ eligiblePolicies: ClaimPolicyOption[]; drafts: DraftCard[]; open: ClaimRow[]; past: ClaimRow[] }`.
    - `ClaimPolicyOption = { reference; product; title; subtitle; startsOn; endsOn; draftReference: string | null }`, where the title is the plate and car or the address line, as the Policies page shows them.
    - `DraftCard = { reference; policyReference; product; incidentType: IncidentType; createdAt: Date; hasDetails: boolean }`.
    - `ClaimRow = { reference; product; incidentType; incidentAt: Date | null; status }`. Open means `OPEN_CLAIM_STATUSES`. Past is `declined` and `settled`. Newest first.
  - `getMyClaimDraft`: `{ reference }` → `{ status: "draft"; claim: DraftView } | { status: "submitted" }`. `DraftView` has its policy as a `ClaimPolicyOption`, `version`, `incidentType`, `fromIncidentAt` fields, location, description, the chips, police and `thirdParties`. A non-draft gives `{ status: "submitted" }`, and someone else's or a missing one gives `NOT_FOUND`.

- [ ] **Step 1: Write the failing tests** in `claim-drafts.int.test.ts` (with the 6.3 world helpers):
  - "starts a car draft and a home draft, with KRB-C references below 90000"
  - "refuses another customer's policy, a lapsed, cancelled or not-yet-started policy, and an ended one"
  - "refuses glass on home and escape_of_water on car"
  - "a second start resumes the draft; two concurrent starts make one draft" (`Promise.all` with two keys)
  - "saveMyClaimDetails draft mode saves blanks; submit mode needs day, location and description"
  - "refuses a day before starts_on or after today, with a field error on day"
  - "refuses homeUninhabitable on a car claim"
  - "turning the third-party chip off removes the parties; police off clears the reference"
  - "a stale version is refused with STALE; a replay with the same key returns the first result and bumps version once"
  - "changing the type from collision to theft keeps car chips; the write never touches another product's chips"
  - "delete removes the draft and its parties; delete and save refuse a submitted claim"
  - "getMyClaimsCentre sorts drafts, open and past, and lists only eligible policies with their draft reference"
  - "no draft write adds audit_log, claim_events or jobs rows"
  - `permissions.int.test.ts`: the new reads join the owner table, and the writes join the "customer B can't touch A's" cases.
- [ ] **Step 2:** Run `vp test src/server/data`. Expected: FAIL.
- [ ] **Step 3:** Implement. Draw the reference with `randomInt(0, 90_000)` padded to 5 digits.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): start, save and delete a draft claim, and the Claims centre read`.
- [ ] **Step 6: Checkpoint review.** Dispatch one reviewer (model `sonnet`) over Tasks 1–3's diff against the spec and Review Focus 1–4. Fix what it confirms, then commit.

---

### Task 4: Server functions, routes, the Claims tab and the Claims centre

**Files:**
- Create: `src/features/claims/server.ts`, `src/features/claims/ClaimsCentre.tsx`, `src/features/claims/claims.css`, `src/features/claims/claims.fixtures.ts`, `src/features/claims/claims-centre.browser.test.tsx`, `src/routes/account_.claims.tsx`
- Modify: `src/features/account/AccountShell.tsx` (`AccountTab` gains `"claims"`), `src/features/account/account-shell.browser.test.tsx`

**Interfaces:**
- Consumes: Task 3's reads and writes.
- Produces: in `server.ts`, the `createServerFn`s `getMyClaimsCentreFn`, `getMyClaimDraftFn`, `startMyClaimFn`, `saveMyClaimIncidentFn`, `saveMyClaimDetailsFn` and `deleteMyClaimDraftFn`, in `settings.ts`'s pattern (envelope `{ input, idempotencyKey }`, `getRequestHeaders()`).
- `ClaimsCentre` props: `{ centre: ClaimsCentreData; phone: string }`. A toast can arrive by `?saved=draft|details|deleted` on `/account/claims`. Step pages navigate there with it, and the page clears the param after showing it.

- [ ] **Step 1: Write the failing tests** in `claims-centre.browser.test.tsx`:
  - "shows a draft card with Started and Continue your claim, linking to the right step" (`hasDetails` false → `/incident`, true → `/what-happened`)
  - "Delete draft asks first, then removes the card and toasts Draft deleted"
  - "shows open claims with a status chip and past claims, neither as links"
  - "Before you start opens with the 999 line"
  - "with no eligible policy, the ended-policy line replaces Start a new claim"
  - "the saved=details toast shows once"
  - In `account-shell.browser.test.tsx`: "tabs read Overview, Policies, Claims, Documents, with Claims current on the Claims centre".
- [ ] **Step 2:** Run `vp test --project browser src/features/claims src/features/account`. Expected: FAIL.
- [ ] **Step 3:** Implement with the existing `Card`, `Chip`, `Button`, `ConfirmDialog` (or the 6.3d dialog's pattern) and toast components. The route copies the policy route's `beforeLoad`, `headers` and title (`Claims · Kerb`).
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): the Claims tab and Claims centre`.

---

### Task 5: Step 1, "What do you need to claim for?"

**Files:**
- Create: `src/features/claims/IncidentStep.tsx`, `src/features/claims/ClaimStepper.tsx`, `src/features/claims/incident-step.browser.test.tsx`, `src/routes/account_.claims_.new.tsx`, `src/routes/account_.claims_.$reference.incident.tsx`

**Interfaces:**
- Consumes: `startMyClaimFn`, `saveMyClaimIncidentFn`, `getMyClaimDraftFn`, `getMyClaimsCentreFn` (for `eligiblePolicies`).
- `IncidentStep` props: `{ policies: ClaimPolicyOption[]; preselected: string | null; draft: DraftView | null }`.
- `ClaimStepper` props: `{ current: 1 | 2 }`, using the existing `Stepper` with the labels "What happened" and "Details".
- `/new?policy=…`:
  - With `policy` naming an eligible policy that has a draft, the loader redirects to that draft's step: `/what-happened` if `hasDetails`, else `/incident`.
  - A `policy` that isn't eligible is ignored, and the choice shows.
- `/$reference/incident`: a submitted claim redirects to `/account/claims`, and a missing one gives the account 404.

- [ ] **Step 1: Write the failing tests:**
  - "with two eligible policies, Which policy? comes first, and the types follow the chosen product"
  - "with one policy, or one preselected, the policy is a line with Change"
  - "Continue is disabled until a type is chosen"
  - "Continue calls start and goes to what-happened; Save and exit goes to the Claims centre with saved=draft"
  - "on a draft, it opens on the saved type, and Continue calls saveMyClaimIncident with its version"
  - "a STALE refusal shows the stale message"
- [ ] **Step 2:** Run `vp test --project browser src/features/claims`. Expected: FAIL.
- [ ] **Step 3:** Implement. The incident types are a radio group of cards with icons from the existing icon set, as Figma draws them. Each submit makes one idempotency key (`crypto.randomUUID()`), kept until the submit settles.
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): step 1, choose the policy and what happened`.

---

### Task 6: Step 2, "Tell us what happened"

**Files:**
- Create: `src/features/claims/WhatHappenedStep.tsx`, `src/features/claims/ThirdParties.tsx`, `src/features/claims/what-happened.browser.test.tsx`, `src/routes/account_.claims_.$reference.what-happened.tsx`

**Interfaces:**
- Consumes: `getMyClaimDraftFn`, `saveMyClaimDetailsFn`, Task 1's helpers.
- `WhatHappenedStep` props: `{ draft: DraftView; today: string }`.
- The location is prefilled with the policy's address line for home when it's blank.
- Field errors from the server are mapped onto their fields by the existing form error helper.
- The route redirects as Task 5's `/incident` route does. With no incident type, it redirects to `/incident`.

- [ ] **Step 1: Write the failing tests:**
  - "the date picker's min and max are the policy's bounds"
  - "Continue shows required errors for date, where and what happened; Save and exit doesn't"
  - "the counter reads 0 / 2,000 and stops input at 2,000"
  - "car shows its three chips and The police attended; home shows its three and I've reported it to the police"
  - "the police reference shows only when police is on"
  - "other people appear with the third-party chip, add up to 3, and home has no registration field"
  - "turning the chip off hides the people and the save sends none"
  - "home prefills where with the address"
  - "Continue saves in submit mode and goes to the Claims centre with saved=details; Save and exit uses draft mode and saved=draft"
- [ ] **Step 2:** Run `vp test --project browser src/features/claims`. Expected: FAIL.
- [ ] **Step 3:** Implement with the existing `TextField`, `Textarea`, `DateField`, `Select` (for the time, in quarter hours) and the toggle chip components. Add any missing piece to `src/components/forms/`, following the existing ones and their browser tests.
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): step 2, tell us what happened`.

---

### Task 7: "Start a claim" on the policy page

**Files:** Modify `src/server/data/policies.ts` (the policy detail gains `claim: { eligible: boolean; draftReference: string | null }`), `src/features/account/PolicyDetailPage.tsx`, `src/features/account/policy-detail.fixtures.ts`. Test: `src/features/account/policy-detail.browser.test.tsx`, `src/server/data/policies.int.test.ts`.

**Interfaces:**
- Consumes: the eligibility rule of Task 3. Move it into one exported helper, `claimablePolicy(policy, today): boolean`, in `claim-drafts.ts`, and use it in both places.

- [ ] **Step 1: Write the failing tests:**
  - Integration: "an active, started policy is eligible, with its draft reference; lapsed, cancelled and not-yet-started policies aren't"
  - Browser:
    - "Start a claim shows on an eligible car and home policy and links to /account/claims/new?policy=…"
    - "it's absent on a lapsed policy"
    - Update 6.2's "Start a claim absent" assertion to match.
- [ ] **Step 2:** Run `vp test src/server/data` and `vp test --project browser src/features/account`. Expected: FAIL.
- [ ] **Step 3:** Implement. On car the button sits beside Certificate, as Figma draws it. On home it sits in the same header slot, alone.
- [ ] **Step 4:** Same runs. Expected: PASS.
- [ ] **Step 5:** Commit `feat(account): Start a claim on the policy page`.
- [ ] **Step 6: Checkpoint review.** Dispatch one reviewer (model `sonnet`) over Tasks 4–7 (the pages, and the change to the shipped policy page) against the spec and Review Focus 1 and 5. Fix what it confirms, then commit.

---

### Task 8: E2E and axe

**Files:** Create `e2e/claims.spec.ts`. Modify `e2e/db.ts` (the email guard gains `claims`). Reuse `e2e/buy-policy.ts`.

- [ ] **Step 1: Write the tests,** using `delivered+e2e-claims-…` emails:
  - "car: start from the policy page, save and exit, resume and fill step 2":
    - Buy car.
    - Start a claim → Collision → Save and exit. The toast reads "Claim saved as a draft." and the Claims centre shows the draft.
    - Continue your claim → step 1 → Continue → fill step 2 with "Another vehicle was involved" and one person → Continue. The toast reads "Claim saved. You'll add photos and send it in the next step."
  - "home: start from the Claims tab": buy home → Claims → Start a new claim → Escape of water → Continue → step 2 has the address prefilled → fill it → Continue → saved.
  - "delete a draft".
  - axe on the Claims centre, step 1 and step 2 at 390, 768 and 1440px.
- [ ] **Step 2:** Once Damion has applied 0031 to `dev`, run `vp exec playwright test e2e/claims.spec.ts` locally with `vp dev` (no Stripe webhooks needed beyond the buy helper's own recipe). Expected: PASS.
- [ ] **Step 3:** Commit `test(claims): E2E for starting, resuming and deleting a claim, axe on the pages`.

---

### Task 9: Done markers and the PR

- [ ] **Step 1:** Mark the spec "done (…; E2E passed on `dev`, {date}; Damion's manual check pending)" and add "Notes from the build". Mark the phase row 6.4 `done` and tick build-plan 6.4.
- [ ] **Step 2:** Run `vp check`, `vp test` and `vp build`. Expected: PASS.
- [ ] **Step 3: Final review.** Dispatch one reviewer (model `sonnet`) over the whole branch. Fix what it confirms.
- [ ] **Step 4:** Commit `docs(account): 6.4 done markers and build notes`. Push, and open the PR into `staging` using `plan/git-workflow.md`'s template. State that:
  - migration 0031 must be applied to `dev` and `prod`;
  - the seed changed, so `dev` needs rebuilding ([dev-database.md](../../dev-database.md) B);
  - it isn't ready to merge until Damion's manual check is done.
