# 6.12 Staff spreadsheet imports

**Status:** done (E2E passed locally on `dev`, 9 Dec 2026; preview to check). Approved by Damion, 9 Dec 2026.
**Phase:** 06-account-claims

## Goal

A staff member with the new **data uploader** role uploads the business's own marketing numbers (weekly paid spend, the comparison sites' monthly statements, email campaign results) at `/staff/imports`, as an `.xlsx` workbook or a `.csv`. The app checks every row against a fixed template, keeps the whole file or rejects it with the problems listed, and stores the rows for the data pipeline. The app never reads them itself.

**Azure Data Factory collects the rows, not the file** (Damion, 9 Dec 2026, keeping the phase plan as written). 6.13's endpoint serves each dataset's checked rows as paged JSON, with the column names as keys, plus a list of withdrawn and replaced batches so silver can delete them. ADF follows the `next` link and writes bronze in ADLS. So the file is parsed and checked once, here, and a rejected file never produces anything ADF can pick up.

**The uploader sees when the pipeline has collected a batch** (Damion, 9 Dec 2026): "Collected 3 Dec, 02:00", or "Waiting for the pipeline" until then.

**Why:** Phase 9 shows cost per quote and per policy by channel (9.5) and reconciles the comparison sites' reported sales against Kerb's policies (9.7). Kerb holds the quotes and policies; the spend and the sites' statements only exist in spreadsheets. 6.14 generates matching files for `dev`.

## Scope

- **In:** the `data_uploader` role and `data.upload` permission; three datasets; templates; upload, check, store; withdraw; replace by re-uploading a month; the imports page; `collected_at` on batches (shown here, set by 6.13); `ACQUISITION_CHANNELS` and `COMPARISON_SITES` in `values.ts` (moved forward from 6.14, which then uses them).
- **Out:** the 6.13 endpoint and its key; editing rows (never; corrections are a re-upload); personal data of any kind; datasets beyond the three; the app reading the rows; ADF and the lakehouse (9.3 onwards).

## Approaches

- **What ADF collects: checked rows from an endpoint** (chosen, Damion, 9 Dec 2026, as the phase plan). *ADF copying the original files out of R2* through its S3-compatible connector was rejected: Databricks would need a second Excel parser holding the same rules, and ADF would need its own way to learn which files were accepted, withdrawn or replaced.
- **How "collected" is recorded: a `collected_at` column on `import_batches`** (chosen, Damion, 9 Dec 2026). 6.12 adds it and shows it; 6.13 stamps it when it serves a batch's last row. *Working it out from 6.13's pull log* was rejected: harder to read, and muddled when a pull fails partway. *ADF calling back when its copy succeeds* was rejected: it breaks 6.13's GET-only rule and adds a step to every pipeline, for proof the uploader doesn't need.

## What exists already

- **Permissions** ([permissions.ts](../../../src/server/auth/permissions.ts)): `PERMISSIONS` and `ROLE_PERMISSIONS`; admin lists every permission explicitly. `staffRoles` in [values.ts](../../../src/server/db/schema/values.ts) is `claims_handler`, `admin`; the database check is `staff_roles_role_check` (migration 0006). 6.8b's `/admin/users` assigns roles.
- **Uploads (4.10)** ([files.ts](../../../src/server/data/files.ts), [uploads/](../../../src/server/uploads)): `createUpload` signs a direct PUT to R2 and writes a `pending` `files` row; `confirmUpload` reads the object's first bytes (`detectType` in [magic.ts](../../../src/server/uploads/magic.ts)) and marks it `ready` or `rejected`. Kinds and limits in `KIND_LIMITS` ([limits.ts](../../../src/server/uploads/limits.ts)); `files_parent_check` ties each kind to a claim or a review; `UPLOAD_RULE` rate limit; both writes are customer-only today (`actor.customerId`). `uploads.cleanup` removes abandoned pending files.
- **Jobs (4.11)** ([jobs/](../../../src/server/jobs)): `JobType`, handlers, `waitUntil` runner with 6-hourly retries and backoff.
- **Console (6.8, 6.10)** ([StaffConsole.tsx](../../../src/features/staff/StaffConsole.tsx)): nav items Claims, Referrals, Reviews, Staff, Audit log, each shown by permission. `/staff` redirects to `/staff/claims` ([index.tsx](../../../src/routes/_staff/staff/index.tsx)), and staff sign-in lands there.
- **Audit** ([actions.ts](../../../src/server/audit/actions.ts)) with its snapshot test; **data contract** ([data-contract.ts](../../../src/server/db/data-contract.ts)) with `copied`.
- No spreadsheet library is installed.

## Decisions

### Who

1. **Role `data_uploader`, permission `data.upload`.** `ROLE_PERMISSIONS.data_uploader = ["data.upload"]`; admin gains `data.upload` in its explicit list. Migration widens `staff_roles_role_check`. `/admin/users` offers "Data uploader" in Add staff and Change roles, and the role label appears wherever roles are listed.
2. **`data.upload` covers everything on the page:** viewing, templates, uploading, withdrawing, downloading an original. Staff 2FA (4.6) applies as for every staff page; no fresh-session check *(my call: nothing here touches a customer, and a mistaken withdrawal is put right by uploading again)*.
3. **Landing:** `/staff` and staff sign-in go to the first console page the person can open, in nav order (Claims, Referrals, Imports, Reviews, Staff, Audit log), so an uploader-only account lands on Imports, not on Claims' No access *(my call)*.
4. **Nav:** "Imports" after Referrals, shown with `data.upload`.

### Datasets

5. **A registry** in `src/server/imports/datasets.ts`: per dataset its key, display name, columns in order, a zod row schema, the uniqueness key within a batch, and the date column that places a row in a month. Shared with the browser for template help text; the zod schemas run on the server.
6. **The three datasets** (no personal-data columns):

   | Key | Name | Columns | Unique within a batch | Month by |
   |---|---|---|---|---|
   | `marketing_spend` | Marketing spend | `week`, `channel`, `platform`, `campaign`, `spend_pence`, `impressions`, `clicks` | week, channel, platform, campaign | `week` |
   | `comparison_site_fees` | Comparison site fees | `week`, `site`, `product`, `appearances`, `click_throughs`, `sales_reported`, `fee_pence` | week, site, product | `week` |
   | `email_campaigns` | Email campaigns | `send_date`, `campaign`, `product`, `sent`, `delivered`, `opened`, `clicked`, `unsubscribed`, `cost_pence` | send_date, campaign, product | `send_date` |

7. **Column rules:**
   - `week` is a Monday (the week's start); `send_date` any date. Accepted as an Excel date cell or `YYYY-MM-DD` text; stored as `YYYY-MM-DD`.
   - `channel` is one of `paid_search`, `paid_social`, `affiliate` (the paid channels in `ACQUISITION_CHANNELS`; comparison sites and email have their own datasets).
   - `platform` (added by Damion, 9 Dec 2026, so paid social and the other paid channels break down by where the money went) is one of `PLATFORMS_BY_CHANNEL` in `values.ts`, and must belong to the row's channel: `paid_search` → `google`, `bing`; `paid_social` → `meta`, `tiktok`, `linkedin`, `snapchat`, `pinterest`, `x`; `affiliate` → `awin`, `cj`, `impact`; `other` with any. 6.14 records the same key on quotes (`acquisition_platform`, from `utm_source`), so cost per quote and per policy splits by platform. *(The list is my default; Damion trims it.)*
   - `site` is a key from `COMPARISON_SITES` (new in `values.ts`: `comparethemarket`, `gocompare`, `moneysupermarket`, `confused`) *(my call: 6.14's referrer matching and `acquisition_campaign` for comparison sites use the same keys)*.
   - `product` is `car`, `home` or `business`. On `email_campaigns` it may be blank, for a campaign that isn't about one product *(my call)*.
   - `campaign` is a slug: `^[a-z0-9][a-z0-9_-]{0,63}$`. It's the only text column, so a formula, a leading `=`, or free text can't get through.
   - Every count and amount is a whole number, 0 or more. Money is in pence, as everywhere in Kerb.
   - Sense checks *(my call)*: `clicks ≤ impressions`; `click_throughs ≤ appearances`; `delivered ≤ sent`, `opened ≤ delivered`, `clicked ≤ opened`, `unsubscribed ≤ delivered`.
   - A repeated unique key within a batch is an error on the second row.
8. **`ACQUISITION_CHANNELS`** goes into `values.ts` now, as 6.14 lists it (`comparison_site`, `paid_search`, `paid_social`, `affiliate`, `email`, `organic`, `direct`), so 6.14 only adds the columns that use it.

### Files

9. **`.xlsx`**: one sheet per dataset, named by its key; a workbook may hold one, two or all three. A sheet with only its header row is skipped (so the full template can be filled in part). An unknown sheet name rejects the file.
10. **`.csv`**: UTF-8 (BOM allowed), comma-separated, a header row, one dataset, chosen by the uploader in the dialog.
11. **Headers** must be exactly the dataset's columns, in any order; an unknown or missing header rejects the file. Header matching ignores case and surrounding spaces *(my call)*.
12. **Cells:** Excel number and date cells are read as values; a formula cell uses the result Excel saved (so a `SUM` in a spend column works), and a formula in `campaign` fails the slug rule *(my call)*. Text in a number column is an error, not coerced.
13. **One month per upload.** The uploader picks the month in the dialog, and every row's `week` or `send_date` must fall in it, or that row is an error ("Week 2026-12-07 isn't in November 2026"). The month is the batch's `period` (`YYYY-MM`) *(my call, agreed in the conversation: comparison statements are monthly and 6.14 writes one workbook per month; correcting one week means re-uploading the month)*.
14. **Limits:** 10 MB, and at most 20,000 data rows across the file *(my call: a month of weekly rows is a few hundred; the cap keeps the check inside one job run)*. A file with no data rows at all is rejected ("This file has no rows to import").
15. **Templates:** "Download template" offers the workbook (all three sheets, header row only) or one dataset's CSV (header row only). Generated on request with exceljs; the workbook's header cells carry a note with each column's rule *(my call: an example row would be imported if left in)*.

### Upload and check

16. **Upload** reuses 4.10 with a new kind **`data_import`**: 10 MB, mimes `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` and `text/csv`, no image handling. Its own writes, `createImportUpload` and `confirmImportUpload`, use 4.10's keys, store and limits for a staff actor with `data.upload`; the customer `createUpload` and `confirmUpload` are unchanged, so customers can't use this kind and staff can't use the others *(settled while planning: the customer writes are built around a parent claim or review)*. The file has **no parent** *(my call: the phase plan's "parent is the upload" would be circular; the upload row below points at the file instead)*: `files_parent_check` gains `kind = 'data_import' and claim_id is null and review_id is null`. Confirm checks the bytes only: `.xlsx` by the ZIP signature `PK\x03\x04` (`detectType` learns it), `.csv` by valid UTF-8 with no NUL bytes in the first 64 KB. Bytes refused here are an error in the dialog only, as 4.10's other kinds (the `files` row is `rejected` and purged as today); no `import_uploads` row, nothing in the list. Headers are checked once, in the job (decision 11), so a wrong header is always a listed problem *(my call, from the builder check)*.
17. **`import_uploads`**, one row per file whose bytes passed confirm (written by confirm, with the job queued in the same transaction): `file_id`, `uploaded_by`, `file_name` (as the uploader's computer named it, for the list), `period`, `format` (`xlsx`/`csv`), `dataset` (CSV only), `status` (`checking`, `accepted`, `rejected`), `errors jsonb` (up to 50, each with sheet, row, column and message, plus a total count), `created_at`, `checked_at`. *(My call, a change from the phase plan, which put `pending` and `rejected` on the batches: a rejected file, or one with an unknown sheet, has no dataset batch to hang its errors on. Batches now exist only for accepted files.)*
18. **The check is a job**, `imports.check`, queued by confirm and run straight away through 4.11's `waitUntil`. It parses with exceljs (both formats), checks every row of every sheet with its dataset's schema and the month rule, and then, in one transaction:
    - **All good:** one `import_batches` row per dataset found (status `ready`, row count) with its `import_rows`; the upload becomes `accepted`; any `ready` batch for the same dataset and period becomes `superseded` (`superseded_by` set). An advisory lock on dataset + period serialises them, and **the newest upload wins** by `import_uploads.created_at`: if a newer upload already has the month's ready batch, the older file's batch is stored straight away as `superseded` by it, and the older upload is still `accepted` (its line reads "Replaced by the 5 Dec upload") *(my call, from the builder check)*.
    - **Any error:** the upload becomes `rejected` with the first 50 errors and the total; no batches or rows.
    - **The job fails** (crash, timeout): the handler catches its own errors and rejects the upload at once with "We couldn't check this file. Please try again.", rather than leaving it to the runner's five attempts over four days. A run that dies outright (timeout) is retried by the runner; the retry finds the upload more than 15 minutes old and rejects it the same way, and until then the page reads a checking upload that old as "couldn't check" *(my call, from the builder check; settled while planning without changing the runner)*.
    - Audits `import.uploaded` (upload id, file id, period, datasets and row counts, batches superseded) on accept; `import.rejected` (upload id, error count) on reject *(my call: the audit log should show every attempt)*.
19. **While checking,** the dialog shows "Checking your file…" and polls every 2 seconds; the uploader can close it, and the list row shows "Checking" until it's done.

### Batches and corrections

20. **`import_batches`**: `upload_id`, `dataset`, `period`, `sheet` (null for CSV), `status` (`ready`, `withdrawn`, `superseded`), `row_count`, `superseded_by` (batch id), `withdrawn_by`, `withdrawn_at`, `collected_at`, `created_at`, `updated_at`. **`import_rows`**: `batch_id`, `row_number` (as in the sheet, header is row 1), `data jsonb` (column names as keys, values typed), `updated_at`. Rows are never updated after insert. Both tables get the usual `updated_at` trigger, so a batch's status change moves its watermark for 6.13.
21. **Withdraw** a `ready` batch: confirm dialog ("Withdraw marketing spend for November 2026? The pipeline will delete these rows."), status `withdrawn`, audit `import.withdrawn`. A superseded or withdrawn batch has no actions.
22. **Replace:** uploading a month that already has a `ready` batch for a dataset in the file shows a warning in the dialog before upload. For a CSV it names the chosen dataset ("This replaces marketing spend for November 2026 (52 rows, uploaded 2 Dec)"); for a workbook the browser doesn't read the file, so it lists every dataset with a ready batch that month, as "replaces any of these it contains" *(my call, from the builder check: no spreadsheet parser in the client bundle)*. The replacement only happens if the new file is accepted.
23. **`collected_at`** is null in 6.12. 6.13 sets it the first time it serves a page that contains the batch's last row. The page shows it for `ready` and `superseded` batches.
24. **Download original:** any batch's ⋯ menu, and a rejected upload's row, offer the original file through 4.10's signed GET. Audit `file.viewed` as the staff file views do.

### The page

25. **`/staff/imports`** in the console shell. Header "Imports" with **Download template** (menu) and **Upload file**. A **Dataset** select (All datasets or one). The list is **uploads, newest first**, keyset paged (20 a page). Each upload shows month, format, who and when; under it one line per dataset batch: name, rows, status ("Ready", "Withdrawn 4 Dec", "Replaced by the 5 Dec upload") and collection ("Collected 3 Dec, 02:00" / "Waiting for the pipeline"), with a ⋯ menu (Withdraw, Download original). A rejected upload shows "Rejected · 3 problems" and **View problems**; a checking one shows "Checking…". Filtering by dataset shows uploads containing that dataset, and only that dataset's lines.
26. **Upload dialog:** file input (`.xlsx`, `.csv`); month select (the current month and the 23 before it, default last month); for a CSV, a Dataset select; the replace warning (decision 22); **Upload**. Then checking, then either "Imported: marketing spend 52 rows, comparison site fees 48 rows" or the problems table.
27. **Problems table** (dialog, also from View problems): Sheet, Row, Column, Problem; up to 50; "and 112 more" when there are more. Plain messages: "spend_pence must be a whole number of pence", "campaign must use only a–z, 0–9, - and _", "Unknown sheet 'Sheet1'. Sheets must be named marketing_spend, comparison_site_fees or email_campaigns".
28. **States:** empty ("No uploads yet" with Download template), No access (as the other consoles), mobile.

### Data

29. **Migration 0038:** `staff_roles_role_check` widened; `files_kind_check` and `files_parent_check` for `data_import`; `import_uploads`, `import_batches`, `import_rows` with checks (statuses, `period` format, `dataset` in the registry's keys, `superseded_by` only when superseded, withdrawn fields only when withdrawn), indexes `import_batches (dataset, period) where status = 'ready'` (unique: one ready batch per dataset and month), `import_batches (updated_at, id)` and `import_rows (batch_id, row_number)` unique, `import_rows (updated_at, id)` for 6.13. Grants for `kerb_app` as the other tables. No backfill.
30. **Data contract:** the three tables with `copied: false` and a note that 6.13 serves them. `import_uploads.uploaded_by` and `import_batches.withdrawn_by` are staff ids (`drop` if ever copied).
31. **Seed:** none *(6.14 makes the files; `dev` gets uploads through the page)*.
32. **Retention:** a `data_import` file that passed confirm stays `files.status = ready` whatever its check says; `import_uploads.status` alone says rejected. Originals of accepted files are kept (they're the record of what was uploaded). `uploads.cleanup` gains a rule for `data_import`: purge the object and mark the file `deleted` 30 days after its upload was rejected; the upload row stays, and its Download original disappears *(my call; 4.10's purge of `files.status = rejected` is unchanged)*.

### Tests

33. **Unit:** each schema accepts a good row and refuses wrong types, negatives, a non-Monday week, channels or sites outside the lists, a non-slug campaign (a leading `=` among them), the sense checks, duplicate keys; header matching; the month rule; the parser reads a workbook and the same rows as CSV to the same data; templates round-trip through the parser with zero rows.
34. **Integration:** only `data.upload` can create, confirm, withdraw, list and download; customers can't use `data_import` and staff can't use the customer kinds; a good workbook becomes three ready batches with every row; one bad row on any sheet rejects the file with sheet, row and column and stores nothing; an unknown sheet rejects; a re-upload of the month supersedes per dataset and a rejected re-upload supersedes nothing; two uploads of the same month in parallel leave one ready batch; withdraw; bytes that are neither xlsx nor UTF-8 CSV are refused at confirm; a dead job rejects the upload; audit rows; the constraint suite for the new checks and the unique index; `/staff` lands an uploader on Imports.
35. **Browser:** list states (ready, collected, replaced, withdrawn, checking, rejected), upload dialog (CSV dataset select, replace warning, problems), withdraw dialog, template menu, empty and No access, nav item by permission.
36. **E2E** (`e2e/imports.spec.ts`, in `e2e.yml`): a fresh staff account made a data uploader (6.10's recipe) downloads the workbook template, uploads a filled workbook for last month, sees three ready batches "Waiting for the pipeline", uploads a CSV with a bad row and sees the problem. 6.13 extends it to pull the rows through the endpoint.

### Figma

37. **Designed in Figma first** (Damion, 9 Dec 2026), reusing 6.10's console frames. Brief: [12-figma-brief.md](12-figma-brief.md). Drawn 9 Dec 2026 on High Fidelity Wireframes (`32:15957`) beside the 6.11b frames.

| Frame | Node |
|---|---|
| Imports · List (web / mobile) | `393:20587` / `393:20876` |
| Imports · Filtered to Comparison site fees | `393:21121` |
| Imports · Dataset menu open (Ready / Replaced / Withdrawn) | `393:21284` / `393:21566` / `393:22312` |
| Imports · Template menu open / Empty / No access | `393:21846` / `393:22132` / `393:22216` |
| Upload · Empty (web / mobile) | `393:22577` / `393:22851` |
| Upload · CSV chosen / Replace warning / Checking / Imported | `393:23088` / `393:23359` / `393:23647` / `393:23885` |
| Upload · Rejected (web / mobile) / Many problems | `393:24145` / `393:24437` / `393:24685` |
| Upload · Couldn’t check / Not a spreadsheet | `393:25257` / `393:25519` |
| View problems · Rejected workbook | `393:25790` |
| Withdraw · Confirm | `393:26047` |
| Toasts · Withdrawn / Imported | `393:27074` / `393:27288` |
| Console menu · Open (Nadia Brooks / Rosa Alvarez, mobile) | `393:27502` / `393:27720` |
| Staff · Add staff / Change roles with Data uploader | `393:27935` / `393:28055` |

## Left to the builder

- Streaming versus loading the whole workbook in exceljs, within the 10 MB and 20,000-row limits.
- How `import_rows` are inserted (chunked multi-row inserts inside the one transaction).
- Whether the problems list is stored as the first 50 or worked out again on View problems (stored is assumed above).
- The note text on each template header.

## Notes from the build

- **Where the code is:**
  - Pure: the datasets and row checks (`src/server/imports/datasets.ts`), reading files (`parse.ts`), the whole-file check (`check.ts`), templates (`templates.ts`), upload months (`periods.ts`), the template download (`template-response.ts`), the job (`job.ts`).
  - Data: migration `0038_staff_imports.sql`; the upload writes in `src/server/data/imports.ts`; the reads and the withdraw in `import-reads.ts`; the job's store/reject helpers and `runImportCheckSoon` in `import-rows.ts`; the 30-day purge in `file-rows.ts`.
  - UI: `src/features/staff/imports/` (page, upload dialog and its polling hook, problems table, withdraw dialog, server functions); route `/staff/imports`; `GET /api/staff/imports/template`; `firstStaffPath` (`src/features/staff/landing.ts`) for `/staff`.
  - Tests: `src/server/imports/*.test.ts`, `job.int.test.ts`, `job-finish.int.test.ts`, `src/server/data/imports.int.test.ts`, `imports-reads.int.test.ts`, the cleanup and permission suites, `imports.browser.test.tsx`, `e2e/imports.spec.ts`.
- **Changed from the spec, or settled while building:**
  - **Audit:** `import.uploaded` is written at confirm by the uploader; the job writes `import.accepted` or `import.rejected` as the system (it has no actor).
  - **A corrupt workbook or a non-UTF-8 CSV** is rejected with its own message ("We couldn’t read this workbook. Save it as .xlsx and try again."); "We couldn’t check this file" is kept for a crash.
  - **Storing can fail for a moment** (a lock wait behind another check of the same month): the job tries once more, then rejects as couldn’t check. Its transaction waits up to 30 s for the month's lock, not the app's usual 5 s (checkpoint review 1).
  - **The reader walks the header's width,** not Excel's used range, so one formatted cell far to the right can't slow a check to a timeout (checkpoint review 1).
  - **Confirm also refuses** a month outside this one and the 23 before, and a CSV without a dataset.
  - **Column rules are typed descriptors,** not zod schemas, so every problem in a row comes back with its own message. CSVs are read by a small RFC 4180 reader rather than exceljs's CSV reader.
  - **Repeats** are looked for only among rows that passed their own checks.
  - **The list orders and pages at the millisecond** (`date_trunc`), the precision the cursor carries (checkpoint review 2).
  - **A rejected or couldn’t-check upload** offers Download original on its row (checkpoint review 2).
  - **Permission failures are `FORBIDDEN`**, as every staff write.
  - **Every refused cell says what it found** (`Found "IG"`), dates, lists and campaigns included, from Damion's preview check (9 Dec 2026).
  - **`platform` column** on `marketing_spend` (decision 7), added after Damion asked how to tell which paid social performed best.
  - **Problem messages keep the column name** ("spend_pence must be a whole number of pence"), though the frames' table drops it.
- **Left as they are (minor, from the reviews):** an `.xlsx` text cell holding only digits is read as a number; `channel`, `platform`, `site` and `product` are case-sensitive; a CSV row number counts records, not lines, when a quoted field spans lines; if the month's newest batch is withdrawn, an older upload still checking becomes ready; a zip bomb inside 10 MB could exhaust the check's memory (staff only, ends in a reject).
- **From the final review:** a data uploader's plain sign-in lands on `/staff` (so Imports), not `/account`; the store raises `statement_timeout` too, or the 10 s default cut the 30 s lock wait short; the E2E imports the oldest month the dialog offers and withdraws all three lines, so it never replaces or leaves data on `dev`. The replace warning uses one wording for a CSV and a workbook (the month's ready datasets; a CSV's list is its own dataset).
- **Migration 0038 on `dev`:** applied by Damion, 9 Dec 2026.

## Commit message

`feat: data uploaders import marketing spend, comparison site fees and email campaigns from a workbook or CSV at /staff/imports, checked row by row, kept whole or rejected with the problems, withdrawn or replaced by month, with when the pipeline collected each batch`
