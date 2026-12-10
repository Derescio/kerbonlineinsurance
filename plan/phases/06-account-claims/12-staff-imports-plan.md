# 6.12 Staff spreadsheet imports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A data uploader uploads a month of marketing spend, comparison site fees and email campaigns as a workbook or CSV at `/staff/imports`; every row is checked, the file is stored whole or rejected with its problems, batches can be withdrawn or replaced by month, and each batch shows when the pipeline collected it.

**Architecture:**
- **Pure (`src/server/imports/`):** the dataset registry and row schemas (`datasets.ts`), the file reader on exceljs (`parse.ts`), the whole-file check (`check.ts`) and the templates (`templates.ts`). No database; unit-tested.
- **Data:** migration 0038 adds the role, the `data_import` file kind, `import_uploads`, `import_batches`, `import_rows`. `src/server/data/imports.ts` holds the staff reads and writes; `import-rows.ts` the row helpers the job uses.
- **Job:** `imports.check` (`src/server/imports/job.ts`) reads the file from R2, runs `checkFile`, and stores or rejects in one transaction. It catches its own errors, so a crash rejects the upload rather than waiting on the runner's retries.
- **UI:** `src/features/staff/imports/` built to the 6.12 frames, route `/staff/imports`, a template download route, the nav item and the landing.

**Tech Stack:** TanStack Start, Drizzle + Postgres, zod, exceljs (new), Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [12-staff-imports.md](12-staff-imports.md). **Frames:** the spec's decision 37 table (`393:*`).

## Global Constraints

- Permission `data.upload` gates every import read and write, the template route and the nav item; `requirePermission(actor, "data.upload")` inside each function. Customers and other staff get `NOT_FOUND`/No access.
- Datasets, columns and order exactly as the spec's decision 6 table. `campaign` matches `^[a-z0-9][a-z0-9_-]{0,63}$`. Counts and pence are integers ≥ 0. `week` is a Monday. Sense checks: `clicks ≤ impressions`; `click_throughs ≤ appearances`; `delivered ≤ sent`, `opened ≤ delivered`, `clicked ≤ opened`, `unsubscribed ≤ delivered`.
- `channel` on `marketing_spend`: `paid_search`, `paid_social`, `affiliate`. `site`: `COMPARISON_SITES` (`comparethemarket`, `gocompare`, `moneysupermarket`, `confused`). `product`: `car`, `home`, `business`; blank allowed on `email_campaigns` only (stored as `null`).
- Period is `YYYY-MM`; every row's `week`/`send_date` must fall in it. Upload month choices: the current month and the 23 before it, default last month.
- Limits: 10 MB; 20,000 data rows per file; up to 50 problems stored, plus the total.
- Whole file or nothing: any problem means no batches and no rows. Newest upload (by `import_uploads.created_at`) wins a dataset+month.
- `import_rows` are never updated. `set_updated_at` trigger on `import_uploads`, `import_batches`, `import_rows`; compare at ms.
- No personal data in any import table except the staff ids `uploaded_by`, `withdrawn_by`.
- Copy (UK English, curly apostrophes in UI), from the brief and frames: "Upload a file"; ".xlsx workbook or .csv, up to 10 MB"; "Which dataset is this?"; "Checking every row…"; "You can close this. The list shows when it’s done."; "Imported for November 2026"; "The pipeline will collect these on its next run."; "We couldn’t import this file. Nothing was stored."; "Fix these and upload the file again."; "and 112 more problems. Fix these and upload again to see the rest."; "We couldn’t check this file. Please try again."; "That file isn’t an .xlsx workbook or a UTF-8 CSV."; "This file has no rows to import"; "November 2026 already has data. This file replaces any of these it contains:"; "Nothing is replaced unless the file passes every check."; "Withdraw marketing spend for November 2026?"; "The 52 rows will be removed from the pipeline at its next run. To put data back, upload the month again."; "Waiting for the pipeline"; "Collected 6 Dec, 02:00"; "Replaced by the 5 Dec upload"; "Withdrawn 7 Nov by Rosa Alvarez"; "No uploads yet"; "Download the template, fill in a month, then upload it here."; role line "Uploads marketing data for the pipeline. Can’t see claims, referrals or customers."
- Only `src/server/data/` touches tables; helpers used inside another write go in `*-rows.ts`. `src/features/**` imports no server module except pure ones (`datasets.ts`, `limits.ts`, `values.ts`, types). Server modules are imported inside handlers.
- Stage files by name; every commit ends with the Claude and Opsed Solutions co-author trailers. Don't run browser tests or the build while `vp dev` is up.

## Review Focus

1. **A real marketing spreadsheet:** spend typed as `1,845.00` or `£1845`, a date cell formatted as text, a trailing blank row, a header with a trailing space. Expect: blank rows ignored, header matched, money as text is a named problem (never coerced). Pinned in Task 3 (`a trailing blank row is ignored`, `money with a comma or £ is a problem, not a number`) and Task 2 (`header matching ignores case and spaces`).
2. **Two uploads of the same month close together, the older finishing last:** the newer stays ready and the older is stored already replaced. Pinned in Task 5 (`an older upload finishing last is stored as replaced`).
3. **The check dies mid-way (timeout):** the upload doesn't sit on "Checking…" for good. Pinned in Task 5 (`a retried check of an old upload rejects it`) and Task 6 (`a checking upload older than 15 minutes reads as couldn’t check`).
4. **An uploader withdraws a batch that a newer upload just replaced:** the withdraw is refused as stale, no audit row. Pinned in Task 6 (`withdrawing a replaced batch is refused`).
5. **A workbook with the template's three sheets, two left header-only:** one batch, the others skipped; a workbook with every sheet header-only is "This file has no rows to import". Pinned in Task 3 (`header-only sheets are skipped`, `no rows at all is a problem`).

---

### Task 1: Migration 0038, values and the data contract

**Files:**
- Modify: `src/server/db/schema/values.ts`, `src/server/db/schema/files.ts` (parent check), `src/server/db/schema/index.ts`, `src/server/db/schema/relations.ts`, `src/server/uploads/keys.ts` (extensions), `src/server/db/data-contract.ts`, `src/server/db/constraints.int.test.ts`, `src/test/factories.ts`
- Create: `src/server/db/schema/imports.ts`, `drizzle/0038_staff_imports.sql` (generated, plus a hand-written part for triggers)

**Interfaces:**
- Produces in `values.ts`: `staffRoles = ["claims_handler", "admin", "data_uploader"]`; `ACQUISITION_CHANNELS = ["comparison_site", "paid_search", "paid_social", "affiliate", "email", "organic", "direct"] as const` and `type AcquisitionChannel`; `COMPARISON_SITES = ["comparethemarket", "gocompare", "moneysupermarket", "confused"] as const`; `IMPORT_DATASETS = ["marketing_spend", "comparison_site_fees", "email_campaigns"] as const` and `type ImportDataset`; `importFormats = ["xlsx", "csv"]`; `importUploadStatuses = ["checking", "accepted", "rejected"]`; `importBatchStatuses = ["ready", "withdrawn", "superseded"]`; `fileKinds` + `"data_import"`; `fileMimes` + `"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"`, `"text/csv"`. `keys.ts` extensions `xlsx`, `csv`.
- Tables (`imports.ts`):
  - `import_uploads`: `id`, `file_id` → files restrict unique, `uploaded_by` → users restrict, `file_name text` (≤ 200), `period text` (check `^\d{4}-(0[1-9]|1[0-2])$`), `format`, `dataset` null (check: in `IMPORT_DATASETS`; not null iff `format = 'csv'`), `status` default `checking`, `errors jsonb` null, `error_total int` null, `checked_at` null (not null iff status ≠ checking), `created_at`, `updated_at`; index `(created_at desc, id desc)`.
  - `import_batches`: `id`, `upload_id` → import_uploads restrict, `dataset`, `period`, `sheet text` null, `status`, `row_count int > 0`, `superseded_by` → import_batches null (not null iff superseded), `withdrawn_by` → users null and `withdrawn_at` null (both not null iff withdrawn), `collected_at` null, `created_at`, `updated_at`; unique `(dataset, period) where status = 'ready'`; index `(updated_at, id)`; index `(upload_id)`.
  - `import_rows`: `id` bigint identity, `batch_id` → import_batches restrict, `row_number int ≥ 2`, `data jsonb`, `updated_at`; unique `(batch_id, row_number)`; index `(updated_at, id)`. Trigger refusing UPDATE and DELETE (`refuse_change()` as 0002's append-only tables).
  - `staff_roles_role_check`, `files_kind_check`, `files_mime_check` widened; `files_parent_check` gains `(kind = 'data_import' and claim_id is null and review_id is null)`.
- Data contract: all three tables `copied: false`, `kind` `mutable` (uploads, batches) and `append_only` (rows), note "Served by the 6.13 endpoint, not the analytics views"; `uploaded_by`, `withdrawn_by` `drop`, `file_name` `drop` *(may name a person)*, the rest `keep`.
- Factories: `makeImportUpload(overrides)`, `makeImportBatch(overrides)` (makes its upload and file when absent).

- [ ] **Step 1: Write the failing tests** in `constraints.int.test.ts`: `a data uploader role is accepted`; `a data_import file has no parent`; `a CSV upload needs a dataset and a workbook has none`; `only one ready batch per dataset and month`; `a superseded batch names its replacement`; `import rows refuse update and delete`; `a period must be YYYY-MM`. The existing `has the set_updated_at trigger on every table with an updated_at column` and the data contract test cover the new tables.
- [ ] **Step 2:** `vp test src/server/db` → FAIL.
- [ ] **Step 3:** Schema, `vp run db:generate`, then the triggers in the same SQL file (with `--> statement-breakpoint`). Apply to the test DB.
- [ ] **Step 4:** `vp test src/server/db src/server/data/files.int.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: import tables, the data uploader role and the data_import file kind`.

### Task 2: Datasets, row checks and the file reader

**Files:**
- Create: `src/server/imports/datasets.ts`, `src/server/imports/datasets.test.ts`, `src/server/imports/parse.ts`, `src/server/imports/parse.test.ts`, `src/server/imports/fixtures/` (built in the test with exceljs, not committed binaries)
- Modify: `package.json` (`exceljs`)

**Interfaces:**
- `datasets.ts` (pure; imports zod and `values.ts` only):
  - `export type Cell = string | number | Date | null`
  - `export interface DatasetSpec { key: ImportDataset; name: string; columns: readonly string[]; uniqueBy: readonly string[]; monthBy: "week" | "send_date"; help: Readonly<Record<string, string>> }` and `export const DATASETS: Readonly<Record<ImportDataset, DatasetSpec>>` (names "Marketing spend", "Comparison site fees", "Email campaigns").
  - `export interface RowProblem { column: string | null; message: string }`
  - `export function checkRow(dataset: ImportDataset, cells: Readonly<Record<string, Cell>>, period: string): { ok: true; data: Record<string, string | number | null> } | { ok: false; problems: RowProblem[] }`: dates out as `YYYY-MM-DD`, numbers as JS integers, blank `product` as null.
  - `export function matchHeaders(dataset: ImportDataset, headers: readonly string[]): { ok: true; order: string[] } | { ok: false; problems: RowProblem[] }` (ignores case and surrounding spaces; names unknown and missing columns).
- `parse.ts`: `export interface ParsedSheet { sheet: string | null; headers: string[]; rows: { rowNumber: number; cells: Record<string, Cell> }[] }`; `export async function readWorkbook(bytes: Uint8Array): Promise<ParsedSheet[]>`; `export async function readCsv(bytes: Uint8Array): Promise<ParsedSheet>`. Cells keyed by the header as written; a formula cell gives its saved result; fully blank rows dropped; row numbers as in the sheet (header is 1).
- Problem messages (exact): `"{column} must be a whole number"`, `"{column} must be a whole number of pence"` (pence columns), with `. Found "{raw}"` appended when the cell had text; `"week must be a Monday"`; `"{column} must be a date (YYYY-MM-DD)"`; `"Week {date} isn’t in {Month YYYY}"` / `"Send date {date} isn’t in {Month YYYY}"`; `"channel must be one of paid_search, paid_social, affiliate"`; `"site must be one of comparethemarket, gocompare, moneysupermarket, confused"`; `"product must be car, home or business"`; `"campaign must use only a–z, 0–9, - and _"`; `"clicks can’t be more than impressions"` (and the same shape for each sense check); `"This row repeats row {n}"` (column null); `"Unknown column '{h}'"`, `"Missing column '{h}'"`.

- [ ] **Step 1: Write the failing tests** (`datasets.test.ts`): `a good row of each dataset passes` (sample rows: `2026-11-02, paid_search, brand_car, 184500, 92000, 3100`; `2026-11-02, gocompare, car, 41000, 2300, 61, 4575000`; `2026-11-12, black_friday, home, 20000, 19650, 8200, 1100, 40, 15000`); `negative and fractional numbers are problems`; `week must be a Monday`; `a row outside the month is a problem`; `a channel outside the paid three is a problem`; `a site outside COMPARISON_SITES is a problem`; `blank product is allowed on email campaigns only`; `campaign refuses '=SUM(A1)', 'Black Friday!' and 65 characters`; `each sense check names its columns`; `header matching ignores case and spaces`; `unknown and missing headers are named`. (`parse.test.ts`): `a workbook gives one sheet per tab with cells by header`; `a formula cell gives its saved value`; `the same rows as CSV give the same cells` (BOM and no BOM); `a trailing blank row is ignored`; `an Excel date cell and 'YYYY-MM-DD' text read the same through checkRow`.
- [ ] **Step 2:** `vp test src/server/imports` → FAIL.
- [ ] **Step 3:** `pnpm add exceljs`; implement both files.
- [ ] **Step 4:** `vp test src/server/imports` → PASS.
- [ ] **Step 5: Commit** `feat: the three import datasets, their row checks, and reading workbooks and CSVs`.

### Task 3: The whole-file check and the templates

**Files:**
- Create: `src/server/imports/check.ts`, `src/server/imports/check.test.ts`, `src/server/imports/templates.ts`, `src/server/imports/templates.test.ts`

**Interfaces:**
- Consumes Task 2.
- `export interface ImportProblem { sheet: string | null; row: number | null; column: string | null; message: string }`
- `export const MAX_ROWS = 20_000; export const MAX_PROBLEMS = 50;`
- `export type CheckedFile = { ok: true; batches: { dataset: ImportDataset; sheet: string | null; rows: { rowNumber: number; data: Record<string, string | number | null> }[] }[] } | { ok: false; problems: ImportProblem[]; total: number }`
- `export function checkFile(sheets: readonly ParsedSheet[], opts: { format: "xlsx" | "csv"; dataset: ImportDataset | null; period: string }): CheckedFile`. Workbook: each sheet name must be a dataset key (`"Unknown sheet '{name}'. Sheets must be named marketing_spend, comparison_site_fees or email_campaigns"`); header-only sheets skipped. CSV: the chosen dataset. Header problems end the sheet's checks. Duplicate keys by `uniqueBy`. Over `MAX_ROWS` data rows: one problem `"This file has more than 20,000 rows. Split it by month."`. No data rows anywhere: `"This file has no rows to import"`. Problems sorted by sheet order, then row; first 50 kept, `total` counts all.
- `templates.ts`: `export async function workbookTemplate(): Promise<Uint8Array>` (three sheets named by key, header row only, a note on each header cell from `DatasetSpec.help`); `export function csvTemplate(dataset: ImportDataset): string` (header line + `\r\n`).

- [ ] **Step 1: Write the failing tests:** `a three-sheet workbook gives three batches`; `header-only sheets are skipped`; `no rows at all is a problem`; `one bad row on any sheet rejects the file with sheet, row and column`; `an unknown sheet rejects the file`; `a repeated key is a problem on the second row`; `money with a comma or £ is a problem, not a number`; `more than 50 problems keeps 50 and counts all`; `over 20,000 rows is one problem`; `a CSV is checked as its chosen dataset`; `templates read back through readWorkbook/readCsv and checkFile as 'no rows to import'`.
- [ ] **Step 2:** `vp test src/server/imports` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `vp test src/server/imports` → PASS.
- [ ] **Step 5: Commit** `feat: an import file is checked whole, and templates for each dataset`.

### Task 4: Permissions, role and the console

**Files:**
- Modify: `src/server/auth/permissions.ts`, `src/server/auth/permissions.test.ts`, `src/features/staff/types.ts` (`ROLE_LABELS.data_uploader = "Data uploader"`, `nav.imports: Record<string, never> | null`), `src/server/data/review-moderation.ts` (`getStaffConsole` sets `nav.imports`), `src/features/staff/StaffConsole.tsx` (Imports after Referrals), `src/features/staff/console.fixtures.ts`, `src/routes/_staff.tsx` (`toolFor` → `"imports"`), `src/routes/_staff/staff/index.tsx`, staff-admin role UI (the Add staff / Change roles role list and its description line), `src/server/data/permissions.int.test.ts`, `src/features/staff/staff-console.browser.test.tsx`

**Interfaces:**
- `PERMISSIONS` + `"data.upload"`; `ROLE_PERMISSIONS.data_uploader = ["data.upload"]`; admin's list + `"data.upload"`.
- `export function firstStaffPath(nav: StaffConsoleData["nav"]): string` in `src/features/staff/landing.ts`: order claims `/staff/claims`, referrals `/staff/referrals`, imports `/staff/imports`, reviews `/admin/reviews`, staff `/admin/users`, audit `/admin/audit`; none → `/staff/claims` (its No access card). `/staff`'s `beforeLoad` redirects to `firstStaffPath(context.staffConsole.nav)`.

- [ ] **Step 1: Write the failing tests:** `data_uploader has only data.upload`; `admin has data.upload`; `firstStaffPath sends an uploader to imports and a handler to claims`; browser: `an uploader's nav shows only Imports`; `admin's nav shows Imports after Referrals`; `Change roles offers Data uploader with its line`. The permission suite picks up `data.upload` for Task 6's reads once they exist.
- [ ] **Step 2:** `vp test src/server/auth src/features/staff` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `vp test src/server/auth src/features/staff src/server/data/permissions.int.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: a data uploader role, the Imports nav item, and staff land on the first tool they can open`.

### Task 5: Upload, confirm and the check job

**Files:**
- Create: `src/server/data/imports.ts` (writes here; reads in Task 6), `src/server/data/import-rows.ts`, `src/server/imports/job.ts`, `src/server/data/imports.int.test.ts`, `src/server/imports/job.int.test.ts`
- Modify: `src/server/uploads/limits.ts` (`KIND_LIMITS.data_import`, `UPLOAD_COPY.notSpreadsheet`), `src/server/uploads/magic.ts` (`detectType` → `"application/zip"` for `PK\x03\x04`), `src/server/uploads/uploads.test.ts`, `src/server/jobs/types.ts` (`"imports.check"`), `src/server/jobs/handlers.ts`, `src/server/jobs/email.ts` (`runSoon` takes the hold check only for `email.send`), `src/server/audit/actions.ts` (+ snapshot), `src/server/data/index.ts`

**Interfaces:**
- `KIND_LIMITS.data_import`: `parent: "none"` (widen `KindLimit.parent` to `"claim" | "review" | "none"`), `image: false`, the two mimes, `maxBytes: 10 * MB`, `maxCount` unused (`Infinity`), `typeMessage: UPLOAD_COPY.notSpreadsheet` = "That file isn’t an .xlsx workbook or a UTF-8 CSV.".
- Writes in `imports.ts` (both `requirePermission(actor, "data.upload")`, rate limit `UPLOAD_RULE` on create):
  - `createImportUpload` input `{ fileName: string (1–200), mime: xlsx | "text/csv", sizeBytes: number }` → `UploadTicket` (4.10's shape, `thumbUpload: null`). Writes a `pending` `files` row, kind `data_import`, owner the staff user, no parent.
  - `confirmImportUpload` input `{ fileId: uuid, fileName: string, period: string, dataset: ImportDataset | null }` → `{ uploadId: string; jobId: number }` or `rejected(notSpreadsheet | notReceived)`. Own pending `data_import` file only. Checks: xlsx → `detectType` is `application/zip`; csv → first 64 KB valid UTF-8 (`TextDecoder` fatal) with no NUL. Refused bytes: object deleted, `files.status = rejected`, as 4.10. Passed: `files.status = ready`, insert `import_uploads` (`checking`), `enqueue` `imports.check` `{ uploadId }` (idempotency key `imports.check:{uploadId}`). The server function then `runSoon`s the job after commit.
- `import-rows.ts`:
  - `storeAccepted(tx: Tx, upload: { id; period; createdAt }, batches: CheckedFile batches): Promise<{ batchIds: string[]; superseded: string[] }>`: takes `pg_advisory_xact_lock(hashtext('import:' || dataset || ':' || period))` per dataset in key order; for each dataset, finds the ready batch for the month and its upload's `created_at`. Older than ours → it becomes `superseded` by ours; ours `ready`. Newer → ours is inserted `superseded` by it. Rows in chunks of 1,000.
  - `rejectUpload(tx, uploadId, problems: ImportProblem[], total: number)`.
- `job.ts`: `export async function importsCheckHandler(job, { db, now }): Promise<HandlerResult>` (function declaration). Payload `{ uploadId }`. Skips unless the upload is `checking`. If `now − created_at > CHECK_STALE_MS` (15 minutes, exported): reject with "We couldn’t check this file. Please try again." (a retried timed-out run). Else reads the object (`getStream`), parses, `checkFile`, then in one transaction `storeAccepted` + `accepted` + audit `import.uploaded`, or `rejectUpload` + audit `import.rejected`. Any thrown error is caught: the upload is rejected with the couldn’t-check message and the handler returns `{ skipped: "check failed" }`.
- Audit actions: `import.uploaded` (entity `import_upload`, properties `{ fileId, period, datasets: { dataset, rows }[], superseded: batchId[] }`), `import.rejected` (`import_upload`, `{ errorTotal }`), `import.withdrawn` (`import_batch`, `{ dataset, period, rows }`).

- [ ] **Step 1: Write the failing tests** (`imports.int.test.ts`): `only data.upload can create and confirm` (customer, claims handler → NOT_FOUND; uploader, admin → ticket); `a customer kind can't be created by staff and data_import can't be created by a customer`; `confirm refuses bytes that are neither xlsx nor UTF-8 CSV`; `confirm writes a checking upload and queues the check`. (`job.int.test.ts`, memory object store): `a good workbook becomes three ready batches with every row`; `the same rows as CSV store the same data`; `a bad row rejects the file and stores nothing`; `a re-upload of the month supersedes per dataset`; `a rejected re-upload supersedes nothing`; `an older upload finishing last is stored as replaced`; `a parse crash rejects the upload as couldn’t check`; `a retried check of an old upload rejects it`; `a second run of a finished check does nothing`; `accept and reject write their audit rows`.
- [ ] **Step 2:** `vp test src/server/data/imports.int.test.ts src/server/imports` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `vp test src/server/data/imports.int.test.ts src/server/imports src/server/uploads src/server/jobs src/server/audit` → PASS.
- [ ] **Step 5: Commit** `feat: upload a workbook or CSV for a month, checked by a job and stored whole or rejected`.

**Checkpoint review 1** (after Task 5): one Sonnet reviewer on Tasks 1–5 (migration, permissions, job, supersede ordering).

### Task 6: Reads, withdraw, download and cleanup

**Files:**
- Modify: `src/server/data/imports.ts`, `src/server/data/imports.int.test.ts`, `src/server/data/file-rows.ts` (`filesToPurge`), `src/server/uploads/cleanup.int.test.ts`
- Create: `src/routes/api/staff/imports/template.ts`, `src/features/staff/imports/types.ts`

**Interfaces (types in `src/features/staff/imports/types.ts`):**
- `ImportBatchLine { id; dataset: ImportDataset; rows: number; status: "ready" | "withdrawn" | "superseded"; withdrawnAt: string | null; withdrawnBy: string | null; replacedByUploadAt: string | null; collectedAt: string | null; updatedAt: string; fileId: string }`
- `ImportUploadView { id; period: string; format: "xlsx" | "csv"; fileName: string; fileId: string | null (null once purged); uploadedBy: string; createdAt: string; status: "checking" | "accepted" | "rejected" | "couldnt_check"; problemTotal: number | null; batches: ImportBatchLine[] }`. `couldnt_check` is how a `checking` upload older than `CHECK_STALE_MS` reads, and a rejected one whose only problem is the couldn’t-check message.
- `ImportPage { uploads: ImportUploadView[]; next: ImportCursor | null }`, `ImportCursor { createdAt: string; id: string }`.
- Reads (`defineRead("data.upload", …)`):
  - `staffListImports({ dataset?: ImportDataset; cursor?: ImportCursor })` → `ImportPage`, 20 a page, newest first; with `dataset`, only uploads holding it and only its lines (a rejected CSV of that dataset counts).
  - `staffGetImportUpload({ uploadId })` → `ImportUploadView & { problems: ImportProblem[] }` (the dialog's poll and View problems).
  - `staffImportsReadyFor({ period, dataset?: ImportDataset })` → `{ dataset; rows; uploadedAt }[]`: the replace warning; all three datasets for a workbook.
  - `staffImportFileUrl({ fileId })` → `FileLink`; only `data_import` files; audits `file.viewed`.
- Write `staffWithdrawImportBatch` input `{ batchId, seenUpdatedAt }`, idempotent `import.withdraw`: locks the batch; not `ready` or `updated_at` moved → `rejected("This batch has changed. Refresh to see it.")`; else `withdrawn`, by, at, audit.
- Template route `GET /api/staff/imports/template?dataset=` (none → workbook `kerb-import-template.xlsx`; a key → `{dataset}-template.csv`), `Cache-Control: private, no-store`, 404 without `data.upload`.
- Cleanup: `filesToPurge` also takes `data_import` files whose upload is `rejected` with `checked_at` older than 30 days; `markPurged` moves them to `deleted`.

- [ ] **Step 1: Write the failing tests:** `only data.upload can list, read, withdraw and download` (the permission suite gains the reads); `the list pages newest first with an exact cursor`; `filtering by dataset shows only its lines`; `a checking upload older than 15 minutes reads as couldn’t check`; `replaced lines name the upload that replaced them`; `the replace warning lists the month's ready datasets`; `withdraw a ready batch`; `withdrawing a replaced batch is refused`; `withdraw writes import.withdrawn`; `download audits file.viewed and refuses a claim file`; `the template route serves the workbook and a CSV to an uploader and 404s for a handler`; cleanup: `a rejected import's file is purged after 30 days and an accepted one is kept`.
- [ ] **Step 2:** `vp test src/server/data/imports.int.test.ts src/server/uploads/cleanup.int.test.ts src/server/data/permissions.int.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5: Commit** `feat: list, withdraw and download imports, template downloads, and rejected imports cleaned up after 30 days`.

### Task 7: The imports page

**Files:**
- Create: `src/routes/_staff/staff/imports.tsx`, `src/features/staff/imports/ImportsPage.tsx`, `UploadDialog.tsx`, `ProblemsTable.tsx`, `WithdrawDialog.tsx`, `TemplateMenu.tsx`, `NoImportAccess.tsx`, `copy.ts`, `format.ts` (month and time labels), `imports.css`, `imports.fixtures.ts`, `imports.browser.test.tsx`, `src/features/staff/imports/use-import-upload.ts`
- Modify: `src/features/staff/server.ts` (server functions for Task 5 and 6), `src/features/uploads/client.ts` (`uploadFile` accepts a plain file with no thumbnail, if it doesn't already)

**Interfaces:**
- Route search `{ dataset?: ImportDataset; cursor?: string }`; loader returns `{ noAccess: true }` without `nav.imports`, else the page.
- `ImportActions { list; get(uploadId); readyFor(period, dataset); withdraw(batchId, seenUpdatedAt); fileUrl(fileId); upload(file, period, dataset, onProgress): Promise<{ uploadId } | { error: string }> }`, handed to the components as 6.8c does.
- `useImportUpload` polls `get` every 2 s while `checking`, stops on accepted, rejected or `couldnt_check`, and on unmount.

Build to the frames (decision 37): list groups, badges (Ready success, Withdrawn neutral, Replaced neutral, Rejected danger, Checking info), the collection line, ⋯ menu per status, template menu, empty, No access; dialog states Empty, CSV chosen, Replace warning ("Upload and replace"), Checking, Imported, Rejected (table, cards under 600 px), many problems, Couldn’t check ("Try again"), Not a spreadsheet; View problems; Withdraw; toasts.

- [ ] **Step 1: Write the failing tests** (browser, fixtures from the brief's sample data): `the list shows each upload with its dataset lines`; `collected and waiting lines read as in the frames`; `a rejected upload offers View problems`; `the dataset filter changes the search`; `the ⋯ menu offers Withdraw only on ready lines`; `a CSV asks which dataset`; `the replace warning lists the month's datasets and the button reads Upload and replace`; `checking polls until imported`; `rejected shows the problems table and the more line`; `couldn’t check offers Try again`; `withdraw confirms and shows the toast`; `empty and No access`; axe clean on the list and the open dialog.
- [ ] **Step 2:** `vp test --project browser src/features/staff/imports` → FAIL.
- [ ] **Step 3:** Implement; regenerate routes (`tsr generate`, then re-append TanStack Start's Register block to `routeTree.gen.ts`).
- [ ] **Step 4:** `vp test --project browser src/features/staff` → PASS; then the whole browser project together before pushing.
- [ ] **Step 5: Commit** `feat: the imports page: upload, problems, withdraw and templates, built to the 6.12 frames`.

**Checkpoint review 2** (after Task 7): one Sonnet reviewer on Tasks 6–7 against the frames and the spec.

### Task 8: E2E, docs and the PR

**Files:**
- Create: `e2e/imports.spec.ts`
- Modify: `e2e/db.ts` (`makeStaffRole(email, displayName, roles)` or extend `makeStaffAdmin` with roles), `.github/workflows/e2e.yml` (if specs are listed), `e2e/a11y.spec.ts` (`/staff/imports`), `plan/phases/06-account-claims/12-staff-imports.md` (status, Notes from the build), `plan/phases/06-account-claims/phase.md` (6.12 done), `plan/build-plan.md` (tick 6.12)

- [ ] **Step 1: Write the E2E** (6.10's staff recipe, role `data_uploader`): a fresh uploader lands on `/staff/imports` → Download template (workbook) → fill its three sheets for last month with exceljs in the test → upload → "Imported for {last month}" → three Ready lines "Waiting for the pipeline" → upload a CSV of `email_campaigns` with `Black Friday!` as the campaign → the problem row shows → withdraw the marketing spend line → "Withdrawn".
- [ ] **Step 2:** Run locally against your own `vp dev` port (check 3000 first) → PASS. Migration 0038 needs Damion's `db:migrate` on `dev` before the preview.
- [ ] **Step 3:** Docs: the spec's status and Notes from the build (what moved from the spec, where the code is); phase.md and build-plan.md ticks.
- [ ] **Step 4:** Final whole-branch Sonnet review; fix what it finds.
- [ ] **Step 5: Commit, push, PR** per `plan/git-workflow.md` (template sections, done-markers in this PR), PR body with the Opsed Solutions trailer.
