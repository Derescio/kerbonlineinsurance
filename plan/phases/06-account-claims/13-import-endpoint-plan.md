# 6.13 Import endpoint for ADF Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Azure Data Factory collects each dataset's checked import rows, and the withdrawn and replaced batches, from two paged read-only GET endpoints behind a pipeline key, rate-limited and logged in `import_pulls`, stamping `collected_at` when a batch's last row is served.

**Architecture:**
- **Pure (`src/server/imports/pipeline-*.ts`):** the key check, the cursor, parameter parsing and page shaping. No database; unit-tested.
- **Data (`src/server/data/import-pulls.ts`):** the two keyset page reads, the `collected_at` stamp and the pull log; migration 0039 adds `import_pulls`; housekeeping purges it after 90 days.
- **Routes:** one shared handler (`src/server/imports/pipeline-endpoint.ts`) behind `src/routes/api/data/v1/imports/withdrawals.ts` and `$dataset.ts`.

**Tech Stack:** TanStack Start server routes, Drizzle + Postgres, `node:crypto`, Vitest (`vp test`: unit, integration), Playwright.

**Spec:** [13-import-endpoint.md](13-import-endpoint.md).

## Global Constraints

- GET only. No session or cookie is read. Every response: `Cache-Control: no-store`, JSON.
- Key: `Authorization: Bearer <key>`; env `IMPORTS_PIPELINE_KEY_HASHES`, comma-separated lowercase hex SHA-256 of the plain key. Constant-time compare against every hash. Missing/empty env, no header or a wrong key → 401 `{"error":"unauthorized"}` + `WWW-Authenticate: Bearer`, not logged.
- Rate rule `IMPORT_PULL_RULE = { max: 600, windowSeconds: 3600 }`, key `imports.pull:pipeline`, checked after the key. Over → 429 `{"error":"rate_limited"}`, `Retry-After: 3600`.
- Unknown dataset → 404 `{"error":"unknown_dataset"}`. Bad params or cursor → 400 `{"error":"bad_request","detail":…}`.
- `limit` 1–5000, default 1000. `since` ISO 8601 with a zone; the server reads from `since − 5 minutes`. A cursor wins over `since`.
- Order and paging on `(updated_at, id)`; timestamps carried as UTC ISO text with microseconds (`YYYY-MM-DDTHH:MM:SS.ffffffZ`), compared in SQL as `::timestamptz`.
- Row keys: the dataset's columns in registry order, then `_row_id`, `_batch_id`, `_period`, `_row_number`, `_updated_at`. Page: `{ rows, next, watermark }`; withdrawals entries `{ batch_id, dataset, period, status, changed_at }`.
- Only `ready` batches' rows are served; withdrawals serves `withdrawn` and `superseded` batches.
- `collected_at` set once (`where collected_at is null`) in the request that serves a batch's row `row_count + 1`.
- Only `src/server/data/` touches tables. Stage files by name; every commit ends with the Opsed Solutions and Claude co-author trailers. Don't run browser tests or the build while `vp dev` is up. After `generate-routes`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.

## Review Focus

1. **A whole batch shares one `updated_at`** (one store transaction), so page boundaries fall inside a run of equal timestamps. Expect every row once. Pinned in Task 4 (`paging a batch at limit 2 serves every row once`).
2. **A batch is replaced between two pages of a run.** Its later pages stop; it shows in withdrawals. Pinned in Task 4 (`a batch replaced mid-run drops out and shows in withdrawals`).
3. **The hash pasted into Vercel with a trailing newline, upper-case hex or a stray space after the comma.** Expect it to still match. Pinned in Task 2 (`hashes are trimmed and lower-cased`).
4. **A batch's last row is on page 2.** Page 1 doesn't stamp; page 2 does; a later full re-pull doesn't move it. Pinned in Task 3 (`stamps only on the page with the last row, once`).
5. **`since` later than every row** (ADF's normal quiet night). Expect `rows: []`, `next: null`, `watermark` echoing `since`. Pinned in Task 4 (`a quiet run echoes since as the watermark`).

---

### Task 1: Migration 0039, the data contract and the purge

**Files:**
- Create: `src/server/db/schema/import-pulls.ts` (or add to `imports.ts`, builder's call), `drizzle/0039_import_pulls.sql` (generated, plus the trigger)
- Modify: `src/server/db/schema/index.ts`, `src/server/db/data-contract.ts`, `src/server/data/job-rows.ts` (`ExpiredRows`, `deleteExpiredRows`), `src/server/db/constraints.int.test.ts`, `src/server/jobs/daily.int.test.ts`
- Spec fix: decision 22 says `.env`; the repo's local file is `.env.local`.

**Interfaces:**
- Produces table `importPulls` / `import_pulls`: `id` bigint identity PK; `route text not null` check in (`rows`, `withdrawals`); `dataset text` null, check `(route = 'rows') = (dataset is not null)` and dataset in `IMPORT_DATASETS`; `since timestamptz` null; `cursor_at timestamptz` null; `row_count int not null` check `>= 0`; `status int not null` check `between 100 and 599`; `created_at`. Index on `created_at`. `BEFORE UPDATE` trigger `import_pulls_append_only` → `refuse_change()`. Grants as the other tables.
- Data contract `import_pulls`: grain "one request to the 6.13 import endpoint", `changeColumn: "created_at"`, `kind: "append_only"`, `copied: false`, every column `keep`.
- `ExpiredRows.importPulls: number`; `deleteExpiredRows` deletes `import_pulls` with `created_at < now − 90 days`.

- [ ] **Step 1: Write the failing tests:** in `constraints.int.test.ts`, `an import pull for rows names a dataset and withdrawals none`, `an import pull can't be updated`, `an import pull can be deleted`; in `daily.int.test.ts`, `housekeeping removes import pulls over 90 days old` (one at 91 days goes, one at 89 stays, `importPulls: 1`).
- [ ] **Step 2:** `vp test src/server/db/constraints.int.test.ts src/server/jobs/daily.int.test.ts` → FAIL.
- [ ] **Step 3:** Schema, `vp run db:generate`, hand-add the trigger after a `--> statement-breakpoint`; contract entry; the purge.
- [ ] **Step 4:** Same command → PASS; `vp test src/server/db` (the data-contract test covers every table) → PASS.
- [ ] **Step 5: Commit** `feat(imports): import_pulls table, its contract entry and 90-day purge`.

### Task 2: Pure pieces: key, cursor, params, page shaping, and the key script

**Files:**
- Create: `src/server/imports/pipeline-auth.ts`, `pipeline-cursor.ts`, `pipeline-params.ts`, `pipeline-page.ts`, each with a `.test.ts`; `scripts/pipeline-key.ts`
- Modify: `src/server/env.ts`, `src/server/imports/datasets.test.ts`, `.env.example` (section "Import endpoint (6.13)" next to Cron), `package.json` (`"pipeline-key": "node scripts/pipeline-key.ts"`)

**Interfaces:**
- `env.ts`: `getPipelineKeyHashes(source = process.env): string[]`, splitting on `,`, trimming, lower-casing, keeping only `/^[0-9a-f]{64}$/`; `[]` when unset (the route then refuses everything; no throw).
- `pipeline-auth.ts`: `hashPipelineKey(key: string): string` (hex SHA-256); `isPipelineAuthorized(header: string | null, hashes: readonly string[]): boolean`: `false` for `[]`; hashes the part after `Bearer ` (or the empty string when the prefix is missing, still comparing, so timing doesn't tell), then `timingSafeEqual` against **every** hash, OR-ing the results.
- `pipeline-cursor.ts`: `interface PullCursor { t: string; i: number; w: string | null }`; `encodeCursor(c: PullCursor): string` (base64url JSON); `decodeCursor(s: string): PullCursor | null` (null unless `t` matches the µs ISO pattern, `i` a positive safe integer, `w` null or the pattern).
- `pipeline-params.ts`: `OVERLAP_MS = 300_000`, `DEFAULT_LIMIT = 1000`, `MAX_LIMIT = 5000`; `parsePullParams(url: URL): { ok: true; since: Date | null; sinceText: string | null; cursor: PullCursor | null; limit: number } | { ok: false; detail: string }`. `since` must match an ISO date-time with `Z` or `±hh:mm`.
- `pipeline-page.ts`: `type PipelineRow = { id: number; batchId: string; period: string; rowNumber: number; rowCount: number; data: Record<string, unknown>; updatedAt: string }`; `flattenRow(columns: readonly string[], row: PipelineRow): Record<string, unknown>`; `nextUrl(url: URL, cursor: PullCursor): string` (same URL, `cursor` set, `since` dropped, `limit` kept).
- `scripts/pipeline-key.ts`: prints `key: <32 random bytes base64url>` and `hash: <hashPipelineKey(key)>`, nothing else.

- [ ] **Step 1: Write the failing tests:**
  - auth: `the right key passes`; `a second listed hash passes`; `a wrong key, no header, or a header without Bearer fails`; `no hashes fails everything`.
  - env: `hashes are trimmed and lower-cased` (`" ABC…64 \n, def…64"` → two lower-case hashes); `a malformed entry is dropped`; `unset gives []`.
  - cursor: `round trips`; `garbage, wrong types and a millisecond timestamp decode to null`.
  - params: `defaults to limit 1000 with no since or cursor`; `limit 0, 5001 and abc are refused`; `since without a zone is refused`; `a bad cursor is refused`; `a cursor is kept alongside since`.
  - page: `flattenRow puts the columns in registry order then the five underscore fields`; `nextUrl keeps limit, sets cursor and drops since`.
  - datasets: `no column starts with an underscore`; `no dataset is called withdrawals`.
- [ ] **Step 2:** `vp test src/server/imports src/server/env` → FAIL.
- [ ] **Step 3:** Implement the four modules, the env getter, the script, the `package.json` script and the `.env.example` lines (hash in Vercel Preview and Development and `.env.local`; plain key in Key Vault from 9.2, and `E2E_PIPELINE_KEY` for the E2E).
- [ ] **Step 4:** Same command → PASS; `node scripts/pipeline-key.ts` prints a key and a 64-character hash.
- [ ] **Step 5: Commit** `feat(imports): pipeline key check, cursor, parameters and page shaping for the 6.13 endpoint`.

### Task 3: Data: page reads, the stamp and the log

**Files:**
- Create: `src/server/data/import-pulls.ts`, `src/server/data/import-pulls.int.test.ts`
- Modify: `src/test/factories.ts` only if `makeImportBatch` can't already take rows (add `makeImportRows(batchId, n)` if needed)

**Interfaces:**
- Consumes: `PipelineRow` (Task 2); `importPulls` (Task 1).
- `type Position = { t: string; i: number }`.
- `readRowsPage(db: Db, q: { dataset: ImportDataset; after: Position | null; from: Date | null; limit: number }): Promise<PipelineRow[]>` returns up to `limit + 1` rows (the extra tells the caller there's more): `import_rows` joined to `import_batches` with `status = 'ready'` and the dataset; `(updated_at, id) > (after.t::timestamptz, after.i)` when `after`, else `updated_at >= from` when `from`; ordered `updated_at, id`. `updatedAt` selected as `to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.
- `type PipelineWithdrawal = { id: string; dataset: string; period: string; status: "withdrawn" | "superseded"; updatedAt: string }`; `readWithdrawalsPage(db: Db, q: { after: Position | null; from: Date | null; limit: number }): Promise<PipelineWithdrawal[]>` on `import_batches`, same rules, `limit + 1`.
- `stampCollected(db: Db, rows: readonly PipelineRow[]): Promise<string[]>`: the batch ids among `rows` where `rowNumber === rowCount + 1`, updated `set collected_at = now() where id = any(...) and collected_at is null`; returns the ids it stamped.
- `logPull(db: Db, entry: { route: "rows" | "withdrawals"; dataset: ImportDataset | null; since: Date | null; cursorAt: string | null; rowCount: number; status: number }): Promise<void>`.

- [ ] **Step 1: Write the failing tests:** `reads only ready batches of the dataset`; `after a position, reads strictly after it within equal timestamps` (5 rows of one batch, after the 2nd → rows 3–5); `from reads rows at or after it`; `returns limit + 1 when there are more`; `withdrawals reads withdrawn and superseded batches only`; `stamps only on the page with the last row, once` (5-row batch: stamping rows 2–3 stamps nothing; rows 4–6 stamps it; again returns `[]` and `collected_at` unchanged); `logs a pull`.
- [ ] **Step 2:** `vp test src/server/data/import-pulls.int.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same → PASS.
- [ ] **Step 5: Commit** `feat(imports): keyset page reads, collected_at stamp and the pull log`.

### Task 4: The handler and the two routes

**Files:**
- Create: `src/server/imports/pipeline-endpoint.ts`, `src/routes/api/data/v1/imports/withdrawals.ts`, `src/routes/api/data/v1/imports/$dataset.ts`, `src/routes/api/data/v1/imports/-imports.int.test.ts`
- Modify: `src/server/data/rate-limit-rules.ts` (`IMPORT_PULL_RULE`), `src/routeTree.gen.ts` (generated, then the Register block)

**Interfaces:**
- Consumes: Tasks 2 and 3; `limit` and `RateLimitError`; `logSafeError`.
- `pipelineRoute(route: "rows" | "withdrawals"): (ctx: { request: Request; params?: { dataset?: string } }) => Promise<Response>`. Order: key (401, unlogged) → rate limit (429, logged) → dataset (404, logged) → params (400, logged) → read `limit + 1` with `from = since − OVERLAP_MS` → stamp (rows only) → respond. `watermark` tracked as the max of the cursor's `w` and the page's last `updatedAt`; on the last page returned (else null), or `sinceText` on an empty first page. Any error → 500 `{"error":"failed"}`, logged with `logSafeError` and a 500 row in `import_pulls`. Exactly one log row per request past the key.
- Routes: `createFileRoute("/api/data/v1/imports/withdrawals")({ server: { handlers: { GET: pipelineRoute("withdrawals") } } })`; `$dataset.ts` the same with `"rows"`.

- [ ] **Step 1: Write the failing tests** (handlers called directly, as `-cron.int.test.ts`; env hash set per test):
  - `no key or a wrong key gets 401 with WWW-Authenticate and no log`; `an unset key env refuses everything`
  - `an unknown dataset is 404`; `a bad limit is 400`
  - `paging a batch at limit 2 serves every row once` (two batches, 5 and 3 rows, follow `next` to null: 8 distinct `_row_id`s, keys in registry order then the underscore fields, last page's `watermark` = newest `_updated_at`)
  - `since returns only newer rows, and rows inside the overlap` (a row 2 minutes before `since` is served; 10 minutes before isn't)
  - `a quiet run echoes since as the watermark`
  - `a batch replaced mid-run drops out and shows in withdrawals` (page 1, replace the batch, page 2 has none of it; withdrawals lists it `superseded`, a withdrawn one `withdrawn`)
  - `collected_at is set by the page with the last row`
  - `the 601st request in the hour gets 429 with Retry-After` (seed `rate_limits` at 600 for the window rather than looping)
  - `each request past the key writes one import_pulls row with its status`
  - `POST isn't routed` (the route has no POST handler)
- [ ] **Step 2:** `vp test src/routes/api/data` → FAIL.
- [ ] **Step 3:** Implement; `vp run generate-routes` (or the project's route generation), re-append the Register block.
- [ ] **Step 4:** Same → PASS; `vp check` → clean.
- [ ] **Step 5: Commit** `feat(imports): GET /api/data/v1/imports/{dataset} and /withdrawals for ADF`.
- [ ] **Step 6: Checkpoint review** (Sonnet) of Tasks 1–4: paging correctness at equal timestamps, constant-time check, log-once rule, fail-closed paths.

### Task 5: E2E, docs and the PR

**Files:**
- Modify: `e2e/imports.spec.ts`, `.github/workflows/e2e.yml`, `plan/phases/06-account-claims/13-import-endpoint.md` (Status, Notes from the build), `plan/phases/06-account-claims/phase.md` (6.13 row `done`), `plan/build-plan.md` (6.13 box)

- [ ] **Step 1:** In `imports.spec.ts`, after the three lines show ready and before withdrawing: if `E2E_PIPELINE_KEY` is set, `GET {BASE_URL}/api/data/v1/imports/marketing_spend?since=<time just before the upload>` with the bearer key, follow `next`, and expect rows whose `_batch_id` set is non-empty and whose `campaign` values match the uploaded sheet; reload the page and expect the marketing spend line to read "Collected". Without the key, `test.info().annotations.push` a skip note and carry on. Then withdraw as now. Update the header comment.
- [ ] **Step 2:** `e2e.yml`: `E2E_PIPELINE_KEY: ${{ secrets.E2E_PIPELINE_KEY }}` with a one-line comment.
- [ ] **Step 3:** Check port 3000 first; run `vp dev` on a free port with the key's hash in `.env.local`, then `BASE_URL=http://localhost:<port> E2E_PIPELINE_KEY=… vp exec playwright test e2e/imports.spec.ts` → PASS. (Needs 0039 on `dev`: Damion's `db:migrate`.)
- [ ] **Step 4:** Stop `vp dev`; `vp check`, `vp test` (all projects), `vp build` → PASS.
- [ ] **Step 5:** Final whole-branch review (Sonnet); fix what's real; record the rest in the spec's Notes.
- [ ] **Step 6:** Done-markers: spec Status, `phase.md` row, `build-plan.md` box. Commit by name; push; PR into `staging` with the template (Slice, Done when, Preview, Checks), titled with the spec's commit message, body ending with the Opsed Solutions line and the Claude Code line. Note Damion's set-up (decision 22) in the PR.
