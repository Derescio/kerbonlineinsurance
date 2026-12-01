# 6.5 Damage photos, documents, review and submit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer adds damage photos and PDFs to their draft claim, reviews it, ticks the declaration and submits it. The claim becomes `received`, with its first event, an audit row and a confirmation email, and the customer sees its reference.

**Architecture:**
- **One new write, `submitMyClaim`,** in `src/server/data/claim-drafts.ts`, next to 6.4's draft writes. It reuses `lockMyDraft`, the version check and the idempotency key.
- **Uploads reuse 4.10 unchanged** (`createUpload`, `confirmUpload`, `deleteMyFile`, `listMyClaimFiles`, `getMyFileUrl`, and `uploadFile` in the browser). They get production server functions in `src/features/claims/server.ts`, since the 4.10 ones are `devOnly`.
- **One route per page,** keyed by the draft's reference, as in 6.4: `documents`, `review` and `submitted`.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe, Resend through the jobs table.

**Spec:** [05-claims-submit.md](05-claims-submit.md). Figma: Claims – Web `37:29813` (Documents `157:13606`, Review `157:13853`, Track status `157:14050`), plus the Figma agent's new 6.5 frames, whose node IDs Damion passes on (spec decision 3).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.5-claims-submit`, made from `staging`. The spec is already committed.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- Don't run browser tests or `vp build` while `vp dev` is running.
- After `tsr generate`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.
- There's no migration. `dev` needs nothing new before the E2E.

**Figma:** the frames' node IDs are in the spec's Sources. For step 3 on web, build from Limit reached `293:15424` and Empty `293:15144`, because `293:13498` is broken. Where a frame and this plan disagree on copy or layout, the frame wins. Record the difference in the spec's "Notes from the build". Tasks 1–4 don't wait.

**Values:**
- Limits come from `KIND_LIMITS` (4.10): `claim_photo` 10 per claim, `claim_document` 5 per claim. Never restate the numbers in code. Read them from `KIND_LIMITS`.
- Submit sets `status = 'received'`. The event is `type = 'submitted'`, `visibility = 'customer'`, `from_status = 'draft'`, `to_status = 'received'`, `actor_user_id` = the customer's user.
- The audit action is `claim.submitted` (entity `claim`, description "A customer submitted a claim").
- The email template is `claim_received`, with params `{ reference, policyLine, url }` and idempotency key `claim-received:{claimId}`.
- The analytics event is `claim_submitted`, with `{ product, incident_type }` only.
- The darker warning token is `--amber-700: #945600` (5.32:1 on `--amber-100`).

**Copy, verbatim** (Figma's frames may override these):
- **Step 3:**
  - Title "Add photos and documents".
  - Sub-line "Good evidence helps us assess your claim more quickly."
  - Sections "Damage photos" ("{n} of 10") and "Documents" ("{n} of 5").
  - Buttons "Choose photos" and "Choose PDFs".
  - Car hints: photos "Clear photos of the damage from a few angles. JPG, PNG or HEIC, up to 10 MB each."; documents "PDFs only, like a police report, repair estimate or receipt. Up to 10 MB each."
  - Home hints: photos "Photos of the damage, and the cause if you can see it, like a burst pipe or a forced lock."; documents "PDFs only, like a repair quote, receipts or a tradesperson's report."
  - At the limit: "You've added 10 photos, the most we can take." / "You've added 5 documents, the most we can take."
  - Left-over pending row: "This upload didn't finish", with "Remove".
  - Buttons: "Back", "Save and exit", "Continue to review".
- **Step 2's Continue:** "Continue to documents".
- **Step 4:**
  - Title "Review your claim", with the sub-line "Check everything is correct before you submit. You can edit any section before continuing."
  - Cards "Incident", "Your statement" ("Edit statement"), "Other people involved" ("Edit"), and "Documents" ("Manage documents", "No photos added", "No documents added").
  - Summary card: "Expected review" "1–2 working days", and "Your excess" {total}.
  - Declaration: "I confirm these details are complete and accurate to the best of my knowledge." Then "Giving false information may affect your claim or policy."
  - Panel "Ready to submit", reading "Your draft was saved at {HH:mm}."
  - Buttons "Back" and "Submit claim" / "Submitting…". There's no Save and exit on this step (Figma).
  - Summary card title "Claim summary". Declaration label "Accuracy declaration".
  - The "Ready to submit" panel also reads "We will confirm your claim reference immediately. An assessor normally reviews {vehicle damage | damage to your home} within 1–2 working days.", with the link "Edit incident details" (to step 1).
- **Step 3 additions (Figma):** "Optional · WebP is also supported." under the photo hint; "Photos and documents are optional. You can continue without adding any." above the buttons; mobile's photo button reads "Add photos".
- **Submitted page:** no stepper (Figma).
- **Refusals:**
  - Pending file: "Wait for your uploads to finish, or remove the ones that didn't."
  - Missing details: "Some details are missing. Check {Incident|Details}."
  - No declaration: "Tick the declaration to submit your claim."
  - Plus 6.4's `STALE_CLAIM` and `CANT_CLAIM_ONLINE`.
- **Submitted page:**
  - "Claim {reference}" / "We've received your claim".
  - "We'll email you at each step. An assessor normally reviews it within 1–2 working days."
  - Button "Back to claims".
- **Email:**
  - Subject "We've received your claim {reference}".
  - Body: the policy line, "An assessor normally reviews it within 1–2 working days. We'll email you at each step.", and a button "View your claims" linking to `/account/claims`.

## Review Focus

1. **A tab is closed mid-upload, then the customer comes back and submits.** The `pending` row shows as "This upload didn't finish", and Submit is refused until it's removed. Task 2 and Task 5 test this.
2. **The policy ends or lapses between review and submit.** Submit refuses with `CANT_CLAIM_ONLINE`, and the claim stays a draft. Task 2 tests this.
3. **Submit is pressed twice, or in two tabs.** There's one claim, one event, one audit row and one email, and the second tab lands on the Submitted page. Task 2 and Task 6 test this.
4. **Someone opens `/documents`, `/review` or `/submitted` for another customer's reference.** They get the account 404 and never learn whether it exists. Task 4 tests this.
5. **A photo hits the limit in one tab while another tab is open.** The server's refusal ("This claim already has 10 photos") shows on the tile, and the counter doesn't go above the limit. Task 5 tests this.

---

### Task 1: The warning badge meets AA

**Files:**
- Modify: `src/styles/tokens/colors.css` (add `--amber-700: #945600;` after `--amber-600`), `src/styles/components.css:510-514` (`.kb-badge--warning` uses `color: var(--amber-700)`)
- Test: `src/components/display/display.browser.test.tsx`

- [ ] **Step 1: Write the failing test** "the warning badge's text is at least 4.5:1 on its background". Render `<Badge tone="warning">Lapsed</Badge>`, read `getComputedStyle` color and background-color, compute the WCAG ratio (a small `contrastRatio(rgbA, rgbB)` helper in the test file), and assert `>= 4.5`.
- [ ] **Step 2:** Run `vp test src/components/display`. Expected: FAIL (4.33).
- [ ] **Step 3:** Add the token and switch the badge.
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `fix(design): the warning badge's text meets AA contrast`.

---

### Task 2: `submitMyClaim`, its audit action and email

**Files:**
- Modify: `src/server/data/claim-drafts.ts`, `src/server/data/claim-drafts.int.test.ts`, `src/server/data/permissions.int.test.ts`, `src/server/data/index.ts`
- Modify: `src/server/audit/actions.ts` (+ its snapshot), `src/server/email/registry.ts`, `src/server/email/templates.ts` (+ the registry test's snapshot)

**Interfaces:**
- Consumes: 6.4's `lockMyDraft`, `STALE_CLAIM`, `CANT_CLAIM_ONLINE`, `claimablePolicy`, `incidentTypesFor`, `chipsFor`, `incidentDayBounds`, `detailsSubmitSchema`. Also `audit`, `queueEmail` and `runSoon`.
- Produces:
  - `submitMyClaim = defineWrite(schema, { idempotent: { action: "claim.submit" } }, …)`, with input `{ reference: string; version: number; declarationAccepted: true }`.
    - It returns `{ reference: string; alreadySubmitted: boolean }` or a `Rejected`.
  - `SUBMIT_PENDING_FILES`, `SUBMIT_MISSING` (a function `(step: "Incident" | "Details") => string`) and `SUBMIT_NO_DECLARATION`, exported copy constants.

- [ ] **Step 1: Write the failing tests** in `claim-drafts.int.test.ts`:
  - "submits a complete car draft: received, declaration and submitted times set, version bumped, one submitted event, one claim.submitted audit row, one claim_received email job"
  - "submits a home draft with no files"
  - "an error after the update rolls back everything" (make `queueEmail` throw through a test seam and check the claim is still `draft`, with no event and no audit row)
  - "the same idempotency key twice makes one claim, one event, one email"
  - "a second submit with a new key returns alreadySubmitted with the reference"
  - "refuses a stale version with STALE_CLAIM"
  - "refuses another customer's draft with NOT_FOUND"
  - "refuses when the policy has lapsed or ended since the draft was saved, and the claim stays draft"
  - "refuses a draft missing its description with SUBMIT_MISSING('Details')"
  - "refuses a car chip set on a home claim" (set it directly in the database first)
  - "refuses while a file is pending; submits once it's removed or ready; a rejected file doesn't block"
  - "declarationAccepted false is refused with SUBMIT_NO_DECLARATION"
  - "after submit, deleteMyFile is refused and createUpload still works"
  - "a submitted claim frees the policy for a new draft"
  - `permissions.int.test.ts`: customer B can't submit A's draft.
- [ ] **Step 2:** Run `vp test src/server/data/claim-drafts.int.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement, in the spec's decision 7 order. Read `policies` with `.for("update")` as well as the claim. The pending check is `count(*) from files where claim_id = $1 and status = 'pending'`. Queue the email with `to` = the user's email and `policyLine` = the `ClaimPolicyOption` title and subtitle. Call `runSoon` through the same deps that 6.3's emails use, after the write returns.
- [ ] **Step 4:** Add `claim.submitted` to `AUDIT_ACTIONS`, add `claim_received` to the registry (params `z.object({ reference, policyLine, url })`) and the template, and update the snapshots on purpose (`vp test -u` on those two files only).
- [ ] **Step 5:** Run `vp test src/server` and `vp check`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(claims): submit a claim in one transaction, with its event, audit row and email`.
- [ ] **Step 7: Checkpoint review.** Dispatch one reviewer (model `sonnet`) over Task 2's diff against spec decision 7 and Review Focus 1–3. Fix what it confirms, then commit.

---

### Task 3: Reads for the new pages

**Files:**
- Modify: `src/server/data/claims.ts`, `src/server/data/claims.int.test.ts` (or the 6.4 test file holding `getMyClaimDraft`), `src/server/data/permissions.int.test.ts`

**Interfaces:**
- Produces:
  - `DraftView` gains `id: string` (the claim id, the uploads' `parentId`), `savedAt: Date` (`updated_at`) and `excessPence: number` (`compulsory_excess_pence + voluntary_excess_pence`).
  - `DraftCard` gains `detailsComplete: boolean`: `incident_at`, `incident_location` and `description` are all set.
  - `getMySubmittedClaim = defineRead("signed_in", { reference }, …)` returns `{ status: "submitted"; claim: SubmittedView } | { status: "draft" }`. `SubmittedView = { reference; product: ClaimProduct; incidentType: IncidentType; policy: ClaimPolicyOption; excessPence: number; submittedAt: Date }`. Someone else's or a missing one gives `NOT_FOUND`.

- [ ] **Step 1: Write the failing tests:**
  - "getMyClaimDraft returns the claim id, savedAt and the summed excess"
  - "the Claims centre's draft card says detailsComplete only when time, place and description are all saved"
  - "getMySubmittedClaim returns a submitted claim, says draft for a draft, and NOT_FOUND for customer B"
  - Permission suite entry for `getMySubmittedClaim`.
- [ ] **Step 2:** Run `vp test src/server/data`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): reads for the documents, review and submitted pages`.

---

### Task 4: Server functions, routes and navigation

**Files:**
- Modify: `src/features/claims/server.ts`, `src/features/claims/navigation.ts`, `src/features/claims/ClaimsCentre.tsx`, `src/features/claims/WhatHappenedStep.tsx` (button label), `src/features/claims/claims-centre.browser.test.tsx`, `src/features/claims/what-happened.browser.test.tsx`
- Create: `src/routes/account_.claims_.$reference.documents.tsx`, `src/routes/account_.claims_.$reference.review.tsx`, `src/routes/account_.claims_.$reference.submitted.tsx` (each renders a placeholder heading until Tasks 5–7), and `src/features/claims/navigation.test.ts`

**Interfaces:**
- Consumes: Task 2's `submitMyClaim` and Task 3's reads.
- Produces, in `server.ts` (no `devOnly`, each with `actorMiddleware`, and reads sending `private, no-store`):
  - `getMySubmittedClaimFn({ reference }) → { status: "submitted"; claim: SubmittedView } | { status: "draft" }`
  - `listMyClaimFilesFn({ claimId }) → MyClaimFile[]`
  - `createClaimUploadFn(CreateUploadInput) → WriteResult<UploadTicket>`
  - `confirmClaimUploadFn({ fileId }) → WriteResult<UploadResult>`
  - `removeClaimFileFn({ fileId }) → WriteResult<{ fileId; status: "deleted" }>`
  - `openClaimFileFn({ fileId }) → FileLink`
  - `submitMyClaimFn(Envelope<{ reference; version; declarationAccepted: boolean }>) → WriteResult<{ reference; alreadySubmitted: boolean }>`
  - `claimUploadDeps: UploadDeps`, built from the create and confirm functions plus `xhrPut`.
- Produces, in `navigation.ts`:
  - `resumeStep(card: DraftCard): "what-happened" | "documents"`. The type is never null, so step 1 is never the resume target. The spec's "type missing" case can't happen.
  - `goAfterDetails(next, reference)` sends "details" to `/account/claims/${reference}/documents`.
  - `goAfterDocuments(next, reference)` sends "details" to `/review` and "exit" to `/account/claims?saved=draft`.
  - `goToSubmitted(reference)` sends to `/account/claims/${reference}/submitted`.
- **Routes:**
  - `documents` and `review` load `getMyClaimDraftFn`. `{ status: "submitted" }` redirects to `/submitted`.
  - `submitted` loads `getMySubmittedClaimFn`. `{ status: "draft" }` redirects to `/review`.
  - `NOT_FOUND` gives the account 404, as 6.4's routes do.

- [ ] **Step 1: Write the failing tests:**
  - `navigation.test.ts`: "resumeStep goes to documents only when details are complete".
  - `claims-centre.browser.test.tsx`: "Continue your claim links to documents for a complete draft and to what-happened otherwise".
  - `what-happened.browser.test.tsx`: "Continue reads 'Continue to documents'"; the old "You'll add photos…" toast is gone.
- [ ] **Step 2:** Run `vp test src/features/claims`. Expected: FAIL.
- [ ] **Step 3:** Implement, run `tsr generate`, and re-append the `Register` block.
- [ ] **Step 4:** Same run, then `vp check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): routes and server functions for documents, review and submitted`.

---

### Task 5: Step 3, "Add photos and documents" *(waits for the Figma frames)*

**Files:**
- Create: `src/features/claims/DocumentsStep.tsx`, `src/features/claims/PhotoGrid.tsx`, `src/features/claims/DocumentList.tsx`, `src/features/claims/use-claim-uploads.ts`, `src/features/claims/documents-step.browser.test.tsx`
- Modify: `src/features/claims/claims.css`, `src/features/claims/claims.fixtures.ts`, the `documents` route

**Interfaces:**
- Consumes: Task 4's file functions and `claimUploadDeps`, plus `uploadFile` and `UploadError` from `src/features/uploads/client.ts`, and `KIND_LIMITS`.
- Produces: `useClaimUploads(claimId, initial: MyClaimFile[], deps?: UploadDeps)` returns `{ photos: UploadItem[]; documents: UploadItem[]; add(kind, files: File[]); remove(item) }`. `UploadItem = { key; fileId: string | null; kind; name; sizeBytes; state: "uploading" | "ready" | "refused" | "unfinished"; progress: number; message: string | null; thumbUrl: string | null; previewUrl: string | null }`.
  - A `pending` file from the server is `unfinished`. A `rejected` one is `refused` with its message.
  - `add` takes only as many files as the limit leaves free. Any extra ones become `refused` items with the limit copy, uploaded one at a time.
  - `remove` calls `removeClaimFileFn` for an item with a `fileId`, and only drops it locally otherwise.

- [ ] **Step 1: Write the failing tests** (with a fake `UploadDeps`):
  - "shows both sections with counters and the product's hints (car and home)"
  - "a photo shows progress, then its thumbnail; a PDF row shows progress, then Uploaded"
  - "a refused photo tile shows the server's message and can be dismissed"
  - "a pending file from an earlier visit shows 'This upload didn't finish' and Remove calls removeClaimFileFn"
  - "at 10 photos the photo drop zone and button are disabled with the limit line; documents still work"
  - "picking 3 photos with 9 already uploads one and refuses two"
  - "the server's limit refusal from another tab shows on the tile and the counter stays at 10"
  - "at 390px there is no drop zone text, only the buttons"
  - "Continue to review and Save and exit navigate through goAfterDocuments"
- [ ] **Step 2:** Run `vp test src/features/claims/documents-step.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement, following the Figma frames. Revoke `previewUrl` object URLs on unmount. Each remove button's accessible name is "Remove photo {n}" or "Remove {filename}".
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): step 3, damage photos and documents`.

---

### Task 6: Step 4, "Review your claim" *(waits for the Figma frames)*

**Files:**
- Create: `src/features/claims/ReviewStep.tsx`, `src/features/claims/review-step.browser.test.tsx`
- Modify: `src/features/claims/claims.css`, `src/features/claims/claims.fixtures.ts`, the `review` route (which also loads `listMyClaimFilesFn`)

**Interfaces:**
- Consumes: `DraftView` (Task 3), `MyClaimFile[]`, `submitMyClaimFn`, `openClaimFileFn`, `goToSubmitted`, `excessParts`/`wholePounds` from `policy-labels.ts`, and 6.4's label helpers in `incident.ts`.

- [ ] **Step 1: Write the failing tests:**
  - "shows the incident, statement, chips, police reference or No, and the documents with thumbnails and PDF names"
  - "shows Other people involved only when there are parties; home shows no registration"
  - "with no files shows 'No photos added' and 'No documents added'"
  - "shows the summed excess and 'Your draft was saved at HH:mm' in London time"
  - "Submit claim is refused with the declaration copy until the box is ticked"
  - "while submitting the button reads Submitting… and is disabled; success calls goToSubmitted and track('claim_submitted', { product, incident_type })"
  - "alreadySubmitted also goes to the Submitted page"
  - "a refusal (pending files, stale, missing details) shows its message, and a missing-details refusal links to that step"
  - "Edit statement, Edit and Manage documents link to steps 2, 2 and 3"
- [ ] **Step 2:** Run `vp test src/features/claims/review-step.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement, with one idempotency key per press of Submit, as 6.4's saves do.
- [ ] **Step 4:** Same run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): step 4, review and submit`.

---

### Task 7: The Submitted page *(waits for the Figma frames)*

**Files:**
- Create: `src/features/claims/SubmittedPage.tsx`, `src/features/claims/submitted-page.browser.test.tsx`
- Modify: the `submitted` route, `src/features/claims/claims.css`

- [ ] **Step 1: Write the failing test** "shows the reference, 'We've received your claim', the next-steps line, the Claim summary with expected review and excess, and Back to claims linking to /account/claims".
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement, without a stepper (Figma `293:13845`).
- [ ] **Step 4:** Run `vp test src/features/claims`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claims): the submitted page`.
- [ ] **Step 6: Checkpoint review.** Dispatch one reviewer (model `sonnet`) over Tasks 4–7 against spec decisions 1–6 and 9, and Review Focus 1, 4 and 5. Fix what it confirms, then commit.

---

### Task 8: E2E and axe

**Files:** Modify `e2e/claims.spec.ts`. Add fixtures `e2e/fixtures/damage.jpg` (a small JPEG, under 300 KB, with no personal EXIF) and `e2e/fixtures/estimate.pdf` (a one-page PDF).

- [ ] **Step 1: Write the tests:**
  - "car: from a draft, add two photos and a PDF, review and submit":
    - Buy car, then start a claim and fill step 2 → "Continue to documents".
    - Choose photos (two) → both tiles show thumbnails. Choose PDFs → the row reads Uploaded.
    - Continue to review → the Documents card shows two thumbnails and `estimate.pdf`.
    - Tick the declaration → Submit claim → the Submitted page shows "Claim KRB-C-…".
    - Back to claims → the claim is listed as received, and there's no draft card.
  - "home: submit with no files".
  - "submitted claim's review URL redirects to submitted".
  - axe on steps 3, 4 and the Submitted page at 390, 768 and 1440px.
- [ ] **Step 2:** Run locally with `vp dev` and the `kerb-dev` R2 values in `.env.local`: `vp exec playwright test e2e/claims.spec.ts`. Expected: PASS.
- [ ] **Step 3:** Commit `test(claims): E2E for photos, documents, review and submit, axe on the pages`.

---

### Task 9: Done markers and the PR

- [ ] **Step 1:** Mark the spec "done (…; E2E passed on `dev`, {date}; Damion's manual check pending)", add "Notes from the build" (including any Figma differences), and add the new frames' node IDs to Sources. Mark the phase row 6.5 `done` and tick build-plan 6.5.
- [ ] **Step 2:** Run `vp check`, `vp test` and `vp build`. Expected: PASS.
- [ ] **Step 3: Final review.** Dispatch one reviewer (model `sonnet`) over the whole branch. Fix what it confirms.
- [ ] **Step 4:** Commit `docs(account): 6.5 done markers and build notes`. Push, and open the PR into `staging` using `plan/git-workflow.md`'s template, with the spec's commit message as the title. State that:
  - there's no migration;
  - it isn't ready to merge until Damion's manual check, including a photo from a phone, is done on the preview.
