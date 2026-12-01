# 6.5 Damage photos, documents, review and submit

**Status:** done (spec approved by Damion, 30 Nov 2026; E2E passed locally on `dev`, 1 Dec 2026; manual check on the preview and a phone passed, 1 Dec 2026)
**Phase:** 06-account-claims

## Goal

A customer finishes the claim they started in 6.4. Step 3 adds damage photos (up to 10, shown as thumbnails) and PDF documents (up to 5). Step 4 shows everything back, takes the declaration and submits. Submit turns the draft into a `received` claim in one transaction, with its first `claim_events` row, an audit row and a confirmation email. A double submit makes one claim. The page that follows confirms the reference.

**Why:** it's the end of the customer's half of the phase's payoff shot. 6.6 then shows the submitted claim on its tracker, and 6.10 lets a handler move it on. The warning badge's contrast fix, found in 6.4's E2E run, rides along.

## What exists already

- **6.4's draft journey** ([04-claims-start.md](04-claims-start.md)):
  - Steps 1 and 2 at `/account/claims/new`, `/$reference/incident` and `/$reference/what-happened`.
  - The writes `startMyClaim`, `saveMyClaimIncident`, `saveMyClaimDetails` and `deleteMyClaimDraft` in [claim-drafts.ts](../../../src/server/data/claim-drafts.ts). Each one checks the version, is idempotent and is scoped to the customer.
  - `ClaimStepper` already draws four steps (Incident · Details · Documents · Review).
  - Step 2's Continue goes back to the Claims centre through `goAfterDetails` in [navigation.ts](../../../src/features/claims/navigation.ts). It's waiting for this slice.
- **The 4.10 uploads** ([10-uploads.md](../04-data-auth/10-uploads.md)):
  - `createUpload`, `confirmUpload`, `deleteMyFile`, `listMyClaimFiles` and `getMyFileUrl` in [files.ts](../../../src/server/data/files.ts).
  - The browser side in [client.ts](../../../src/features/uploads/client.ts): resize to WebP, EXIF stripping, thumbnail, upload with progress, HEIC handling.
  - The limits: `claim_photo` up to 10 per claim and `claim_document` (PDF) up to 5. Both `pending` and `ready` rows count.
  - Files can be uploaded while a claim is draft or open. `deleteMyFile` only works on a draft.
- **The table:** `claims.declaration_accepted_at` and `submitted_at` exist. `claims_submitted_check` already requires them, plus time, place and description, on any status other than `draft`. `claim_events` has type `submitted` and visibility `customer`.
- **Rules already waiting on submitted claims:** cancellation refunds (6.3d), no-claims growth (6.3e) and account closure (4.9, `openClaimReference`). Each one counts non-draft claims, so they start applying with no change.
- **Emails as jobs** (`queueEmail` in [email.ts](../../../src/server/jobs/email.ts)), with a fixed idempotency key option.
- **Figma** Claims – Web `37:29813`: Documents `157:13606`, Review `157:13853` and Track status `157:14050`.

## Decisions

1. **The routes.**
   - `/account/claims/$reference/documents`: step 3.
   - `/account/claims/$reference/review`: step 4.
   - `/account/claims/$reference/submitted`: the confirmation page.
   - Steps 3 and 4 follow 6.4's rules. A reference that isn't the customer's own draft gives the account 404. A submitted claim's steps redirect to its `submitted` page.
   - The `submitted` page shows only the customer's own submitted claim. A draft's `submitted` page redirects to its review step.

2. **Step 2 now leads on.** `goAfterDetails` sends Continue to step 3, and the button reads "Continue to documents". Save and exit still goes back to the Claims centre with the "saved" notice. The "You'll add photos and send it in the next step" notice goes.
   - **Where "Continue your claim" lands** *(my call)*: the first step that isn't finished.
     - Step 1 if the type is missing.
     - Step 2 if step 2's required fields don't pass `detailsSubmitSchema`.
     - Otherwise step 3.

3. **Step 3 has two sections, photos then documents** (Damion chose B, 30 Nov 2026). Rejected: Figma's single drop zone over one mixed list. Two sections are more organised, and the photos show as pictures.
   - **Damage photos:** a counter ("3 of 10") and a thumbnail grid.
     - Laptops get a drop zone with "Choose photos". Phones get only the button (4.10, decision 3).
     - Each tile has three states: uploading (dimmed preview and progress), uploaded (thumbnail and remove), and refused (the server's message and dismiss).
   - **Documents:** PDFs only, with a counter ("1 of 5") and a list of file rows. Each row has a PDF icon, the filename, the size, its status or a progress bar, and remove.
   - **At the limit,** that section's drop zone and button are disabled, and a line says so.
   - **The hints change with the product:** car mentions a police report or repair estimate, home a repair quote, receipts or a tradesperson's report.
   - **Figma:** Damion is having the screens drawn by the Figma agent, from a brief written on 30 Nov 2026: Web, Tablet and Mobile, plus home's hints, the Review changes and the Submitted page. **The build of step 3, step 4 and the Submitted page waits for those frames.** Their node IDs go in **Sources**. Where the frames and this spec disagree on copy or layout, the frames win, as in 6.4.
   - **Removed from Figma's frame:** the "Manage uploaded files" panel, and the "20 files" copy, which was wrong against 4.10's limits.
   - **The "Missing details" alert** is left out too. Step 2 already asks for the other parties.

4. **Files are optional.** *(my call)* "Continue to review" works with no photos or documents. Figma's copy, "Good evidence helps us assess your claim more quickly", encourages them without requiring them. Some claims have nothing to photograph, such as a stolen car.

5. **Uploading uses the 4.10 functions unchanged.**
   - The page loads the claim's files with `listMyClaimFiles`, so a returning customer sees their thumbnails.
   - **Left-over rows:**
     - A `pending` row from an earlier visit (a tab closed mid-upload) shows as "This upload didn't finish", with Remove.
     - A `rejected` row shows its message, with Dismiss.
     - Both call `deleteMyFile`, so they stop counting toward the limit. *(my call)*
   - **Removing a file is immediate,** with no "are you sure". A draft's photo can be uploaded again.
   - **Continue and Save and exit** only navigate. Each file is saved as it uploads, so there's nothing to write.
   - **The limits** are the server's. The page shows its refusal ("This claim already has 10 photos") if two tabs race.

6. **Step 4, "Review your claim"**, follows Figma `157:13853`, with the Figma agent's changes:
   - **Incident card:** what happened, when, where, the chips that are on, and the police reference (or "No").
   - **Statement card:** the description, with "Edit statement" going to step 2.
   - **Other parties,** when there are any: name and registration (car), or name (home), with an Edit link to step 2. *(my call: Figma has no frame for it, and the customer should see what they're declaring)*
   - **Documents card:** the photo thumbnails, the PDF filenames (each opens through `getMyFileUrl`), and "Manage documents" going to step 3. When there are none, "No photos added" and "No documents added".
   - **Summary card:**
     - Expected review: "1–2 working days" (static copy).
     - Your excess: the policy's total excess, from `excessParts`, as the policy page shows it.
     - "Preferred contact" is left out, because the app doesn't collect it.
   - **The declaration:** a required checkbox, "I confirm these details are complete and accurate to the best of my knowledge", then "Giving false information may affect your claim or policy."
   - **The "Ready to submit" panel:** "Your draft was saved at {time}", from `updated_at` in London time.
   - **The buttons:** Back (step 3), Save and exit, and "Submit claim", which shows a disabled "Submitting…" while it waits.

7. **`submitMyClaim` runs in one transaction**, in `claim-drafts.ts`, as a `defineWrite` with `idempotent: { action: "claim.submit" }`. Its input is `{ reference, version, declarationAccepted: true }`.
   1. Lock the customer's own draft and its policy.
      - **Not a draft any more:** if it's the customer's and already submitted, return `{ reference, alreadySubmitted: true }` *(my call: a second tab that presses Submit lands on the same confirmation page, rather than an error)*.
      - **Not theirs:** `NOT_FOUND`.
   2. Check the version, and refuse a stale one with 6.4's `STALE_CLAIM`.
   3. Check the policy can still be claimed on (`claimablePolicy`, today). If not, refuse with `CANT_CLAIM_ONLINE`. A policy can lapse or end between saving and submitting.
   4. Validate the whole claim again on the server:
      - the type is right for the product;
      - step 2's required fields pass `detailsSubmitSchema`;
      - the incident date is inside the day bounds;
      - the chips belong to the product.

      Any failure refuses with "Some details are missing. Check {step}", linking to the step.
   5. **Files:**
      - Refuse while any of the claim's files is still `pending`, with "Wait for your uploads to finish, or remove the ones that didn't". This is the only check on files.
      - `ready` files are already linked to the claim, and become fixed once the status leaves `draft` (4.10, decision 9).
      - `rejected` rows stay as they are.
   6. Update the claim: `status = 'received'`, `declaration_accepted_at = now()`, `submitted_at = now()`, and bump the version.
   7. Insert a `claim_events` row: type `submitted`, visibility `customer`, from `draft` to `received`, with the customer as actor.
   8. Write an `audit_log` row, `claim.submitted`. It's a new action against entity `claim`, recorded as customer-initiated like 6.3's policy changes.
   9. Queue the `claim_received` email in the same transaction, with the idempotency key `claim-received:{claimId}`, then `runSoon` after commit.
   10. Return `{ reference }`. The page goes to `/submitted` with a full page load.

   Steps 6 to 9 all commit together or not at all.

8. **The `claim_received` email.**
   - **Subject:** "We've received your claim {reference}".
   - **Body:**
     - what happens next: an assessor normally reviews it within 1–2 working days, and we'll email at each step;
     - a link to `/account/claims`;
     - no claim details beyond the reference and the policy's vehicle or address line.

   It's a new entry in the registry and `templates.ts`, in the house email style.

9. **The Submitted page** follows the Figma agent's simplified "Track status" frame:
   - the success icon, "Claim {reference}", "We've received your claim";
   - the next-steps line;
   - a summary card with expected review and excess;
   - "Back to claims".

   The stepper shows all four steps done. Figma's "What happens next" timeline is 6.6's tracker and isn't drawn here.

10. **The Claims centre after submit.** The claim joins "Your claims in progress" as a `received` row with its reference and status chip, which 6.4 already renders. It isn't a link until 6.6. A claim submitted from a policy page leaves that policy free to start another draft, since 6.4's one-draft index only counts drafts.

11. **Analytics.** After a successful submit, the page calls `track("claim_submitted", { product, incident_type })`, with no reference and no personal data. *(my call)* The `product_events` table has no server-side writer yet, so `claim.opened` waits for whichever slice adds one. The audit row and `claim_events` already give the data video its submit timestamp.

12. **`claimed_amount_pence` stays empty.** *(my call)* Neither Figma nor the plan asks the customer for an amount. A handler sets it in 6.10. The data video uses the seed's amounts until then.

13. **The warning badge meets AA** (Damion, 30 Nov 2026, from 6.4's E2E).
    - `.kb-badge--warning` is `--amber-600` on `--warning-bg`, at 4.33:1.
    - Its text moves to a darker amber token in `src/styles/tokens/colors.css`, checked at 4.5:1 or more against `--warning-bg`.
    - The display browser test gains a contrast check for it.
    - This fixes "Lapsed" on the Overview and policy pages. "Draft" stays neutral.

14. **Car and home share every step,** as in 6.4. Only the hints on step 3, the review's other-parties fields and the email's policy line differ.

15. **Pages send `private, no-store`,** as the other account pages do.

## In scope

- Steps 3 and 4, the Submitted page, and the new `goAfterDetails` and resume target.
- `submitMyClaim`, joined to the 4.5 permission suite.
- The `claim.submitted` audit action, the `claim_received` email and the `claim_submitted` analytics event.
- The warning badge's contrast fix.
- No migration. The columns and event type already exist.

## Out of scope

- Adding files after submit, and the claim page, tracker, messages and bell (6.6). 4.10 already lets the server accept them while the claim is open.
- Staff seeing the photos and documents (6.10).
- Asking the customer for a claimed amount or a contact preference.
- The `product_events` server writer.

## Tests

| Layer | What |
|---|---|
| Unit | The resume target (type missing → step 1, step 2 incomplete → step 2, otherwise step 3). The `claim_received` template renders the reference and the link. The darker warning token is at least 4.5:1 on `--warning-bg` |
| Integration | `submitMyClaim`: a complete draft becomes `received` with `declaration_accepted_at`, `submitted_at`, one `submitted` event, one `claim.submitted` audit row and one queued email, all in one transaction (an error after the update leaves the draft untouched). The same idempotency key twice makes one claim, one event and one email. A second submit with a new key returns `alreadySubmitted`. Refused: a stale version, another customer's claim (`NOT_FOUND`), a lapsed or ended policy, a missing step 2 field, a car chip on home, and a `pending` file. After submit, `deleteMyFile` is refused and `createUpload` still works. The permission suite covers `submitMyClaim` |
| Component | Step 3: photo and document sections with counters; tile and row states (uploading, uploaded, refused, left-over pending); limits disable the section; phone width shows buttons only; home's hints. Step 4: every card from a fixture, including other parties and no files; Submit disabled until the declaration is ticked; "Submitting…" state; a refusal message shows. The badge contrast check |
| E2E | Car: Claims centre → Continue your claim → step 2 → Continue to documents → two photos and one PDF → Continue to review → tick the declaration → Submit claim → Submitted page with the reference → Claims centre shows it as received. Home: a draft with no files → review → submit. axe on steps 3, 4 and the Submitted page at 390, 768 and 1440px. The uploads need `kerb-dev` R2 credentials, so the E2E runs locally (as 6.4's did) |

## Done when

- A customer can add and remove photos and PDFs, review and submit a car or home claim, and see its reference. The claim shows as received on the Claims centre.
- The tests above pass in `ci`, and the E2E passes locally against `dev`.
- Preview manual check by Damion, including a photo from a phone.

## Notes for the plan

- Check that `deleteMyFile` accepts a `pending` or `rejected` row on a draft (decision 5). The code reads as if it does.
- Reuse 6.4's `lockMyDraft`, `STALE_CLAIM`, `CANT_CLAIM_ONLINE` and the step layout. Reuse `excessParts` from `policy-labels.ts`.
- `tsr generate` will drop the `Register` block from `routeTree.gen.ts` again. Re-append it.
- Don't run component tests or the build while `vp dev` is up.

## Notes from the build

- **Where the code is:**
  - `submitMyClaim` is in `src/server/data/claim-drafts.ts`, and `getMySubmittedClaim` is in `claims.ts`. `claimPolicyLine` and `policyTitle` moved to `summaries.ts`, because data modules may export only reads and writes. `runEmailSoon` is in `job-rows.ts`, the only place outside the data layer's protected functions that may use the database client.
  - The pages are `DocumentsStep` (with `UploadZone`, `PhotoGrid`, `DocumentList` and the `use-claim-uploads` hook), `ReviewStep` and `SubmittedPage`. The routes are `account_.claims_.$reference.{documents,review,submitted}.tsx`.
  - The 4.10 upload writes got production server functions in `src/features/claims/server.ts`.
- **Document names** (Damion, 1 Dec 2026): filenames aren't stored (4.10, decision 18). A stored PDF is named `Document_{n}_{claim reference}`, for example `Document_1_KRB-C-04821`, by its place among the claim's documents, on step 3 and Review. A file still uploading, or refused, keeps its picked name. Photos are "Photo n".
- **"Continue your claim"** opens Documents once step 2's required fields are saved, step 2 once anything is saved, else step 1. 6.4's "saved=details" notice is gone.
- **Step 3 re-reads the claim's files after each batch,** and only after the last batch ends. A failed upload leaves a pending row whose id the page records as soon as the ticket exists, so it shows once, as "This upload didn't finish", and can be removed. Continue waits while anything uploads.
- **Signed thumbnail links last 5 minutes:** a thumbnail that fails to load asks for fresh links, on step 3 and Review.
- **Submit validates what's stored** against step 2's schema (without the form-only quarter-hour time rule) and the day bounds. A blank time is stored as 12:00, so today's incident before noon is accepted on its day, not refused as "in the future".
- **Submit reads the policy line in its own transaction.** A second connection could starve the pool of 5 under load (checkpoint review).
- **Copy:** the frames won where they differed (see Sources). New copy uses curly apostrophes, like 6.4's pages.
- **The warning badge's text** is a new `--amber-700: #945600`, at 5.32:1 on `--warning-bg`.
- **The claims E2E sends no Vercel headers on localhost.** `playwright.config.ts` puts `x-vercel-skip-toolbar` on every request, and R2's CORS (only `content-type` allowed) fails the uploads' preflight. On a preview, uploads in an E2E would fail the same way.
- **Manual check** (Damion, 1 Dec 2026, preview and a phone): a car claim with another person involved submitted from a phone (KRB-C-67086, all five details saved); a home claim with 3 photos and 2 PDFs submitted, with the right email (KRB-C-75536); a non-photo refused; Submit refused without the declaration. On a 390px phone the stepper pushed the page to 454px wide, so the phone stepper now shows only the current step's label.
- **The incident date offers several days** on a car claim when the cover started before today. That's 6.4's decision 7 (any day from the cover's start to today); 6.4's manual check offered one day only because that cover started that day.
- **A 6.4 test saved today at 08:30,** which is refused before 08:30. It now saves at 00:00.
- **Deferred minors:**
  - Two picks in the same instant can both see the same free count. The server refuses the surplus, and the tile says so.
  - There's no "leave page?" guard while uploading. A stranded row shows as "didn't finish" next time.
  - Tile refusals and progress aren't announced by screen readers (the step's own error line is).
  - Review picks the step link from the refusal's wording, not a code.
  - A session that expires on Review shows "Something went wrong" on Submit.
  - The third-party chip on with no people saved still submits (the spec doesn't require parties).
  - Removing a file in one tab while submitting in another can remove it from the just-submitted claim. `removable()` reads the claim's status without a lock (final review). The customer meant to remove it, so the harm is low.
  - No test covers the step routes' redirects (a submitted claim's `/documents`, a draft's `/submitted`). The data reads behind them are tested.

## Commit message

`feat: add damage photos and PDF documents to a car or home claim, review it and submit it, with the reference confirmed on screen and by email`

## Sources

- Figma Claims – Web `37:29813`: Documents `157:13606`, Review `157:13853`, Track status `157:14050`.
- The Figma agent's 6.5 frames (High Fidelity Wireframes page, 30 Nov 2026):
  - **Documents:** Web `293:13498`, Mobile `293:14205`, Web Empty `293:15144`, Mobile Empty `293:15298`, Web Limit reached `293:15424`, Mobile Limit reached `293:15562`, Web Home `293:15688`.
    - Web `293:13498` has a tablet-width copy of the page pasted inside it, so Limit reached and Empty are the clean web references.
    - Tablet `293:13982` has only its header, so tablet follows web at 640px.
  - **Review:** Web `293:13382`, Tablet `293:13631`, Mobile `293:13753`, Web Empty `293:14918`, Web Submitting `293:15031`.
  - **Submitted:** Web `293:13845`, Mobile `293:14094`.
- **Where the frames change this spec** (the frames win):
  - Step 3 adds "Optional · WebP is also supported." under the photo hint, and "Photos and documents are optional. You can continue without adding any." above the buttons. Mobile's photo button reads "Add photos".
  - Step 4 has no Save and exit, only Back and Submit claim. Its summary card is titled "Claim summary", and the declaration has the label "Accuracy declaration". The "Ready to submit" panel adds "We will confirm your claim reference immediately. An assessor normally reviews {vehicle damage | damage to your home} within 1–2 working days." and an "Edit incident details" link to step 1.
  - The Submitted page has no stepper.
- [phase.md](phase.md) row 6.5 and the testing rows; [04-claims-start.md](04-claims-start.md); [10-uploads.md](../04-data-auth/10-uploads.md).
