# 6.13 Import endpoint for ADF

**Status:** done (unit, integration and browser suites pass; the E2E pull waits on 0039 and the test key on `dev`). Approved by Damion, 10 Dec 2026.
**Phase:** 06-account-claims

## Goal

Azure Data Factory (wired up in 9.3) collects the rows that 6.12's staff imports checked and stored, through a read-only, key-protected JSON API: one paged feed per dataset, plus a feed of withdrawn and replaced batches so silver can delete their rows. Serving a batch's last row stamps `import_batches.collected_at`, which 6.12's page already shows as "Collected 3 Dec, 02:00".

**Why:** Phase 9 joins the business's spend and the comparison sites' statements to Kerb's quotes and policies (9.5, 9.7). 6.12 decided ADF collects the checked rows, never the files (Damion, 9 Dec 2026), so this endpoint is the only way out of the app for that data.

## Scope

- **In:** `GET /api/data/v1/imports/{dataset}`, `GET /api/data/v1/imports/withdrawals`; the pipeline key check; the rate limit; the `import_pulls` log table and its 90-day purge; stamping `collected_at`; integration tests; extending 6.12's E2E to pull its rows.
- **Out:** ADF, Key Vault and the lakehouse (9.2, 9.3); Entra ID tokens (9.2 decides); any UI; writing anything but `collected_at` and the log; the `analytics` views (the import tables stay `copied: false`).

## Approaches

- **Where each pull is logged: a new `import_pulls` table** (chosen, Damion, 10 Dec 2026). One row per request, queryable when 9.3's runs need debugging. *The audit log as the system actor* was rejected: every page of every run would flood 6.8c's viewer. *Server logs only* was rejected: Vercel keeps them for too short a time to look back at a run.
- **The rest follows the phase plan** (approved, Damion, 10 Dec 2026): bearer key compared as hashes like `cron-auth.ts`, `limit()` from `rate-limit.ts`, keyset paging on the `(updated_at, id)` indexes 0038 already made.

## What exists already

- **6.12's tables** ([imports.ts](../../../src/server/db/schema/imports.ts), migration 0038): `import_batches` (`status` `ready / withdrawn / superseded`, `collected_at`, index `(updated_at, id)`), `import_rows` (`id` bigint identity, `batch_id`, `row_number` from 2, `data jsonb`, `updated_at`, index `(updated_at, id)`; updates refused). Rows and their batch are written in one transaction ([import-rows.ts](../../../src/server/data/import-rows.ts)). A withdrawal never brings an older batch back to ready.
- **Dataset registry** `IMPORT_DATASETS` ([datasets.ts](../../../src/server/imports/datasets.ts)) with each dataset's columns in order.
- **Bearer check** `isCronAuthorized` ([cron-auth.ts](../../../src/server/cron-auth.ts)): SHA-256 both sides, `timingSafeEqual`.
- **Rate limiter** `limit(key, rule)` ([rate-limit.ts](../../../src/server/db/rate-limit.ts)): fails closed, counts refused attempts, throws `RateLimitError`.
- **Housekeeping** `deleteExpiredRows` ([job-rows.ts](../../../src/server/data/job-rows.ts)), run daily.
- **Env** ([env.ts](../../../src/server/env.ts)): typed getters with a named error per missing variable.

## Decisions

### Access

1. **The key.** `IMPORTS_PIPELINE_KEY_HASHES` in Vercel env: one or more lowercase hex SHA-256 hashes of the plain key, comma-separated. A request must send `Authorization: Bearer <key>`; the header's hash is compared in constant time with every listed hash (all of them, no early exit), and any match passes. Two hashes let 9.2 swap keys without a gap. The plain key never sits in Vercel; it goes into Key Vault in 9.2. A script `pnpm pipeline-key` prints a new random key (32 bytes, base64url) and its hash.
2. **Refusals.** No header, a wrong key, or the env var missing or empty: **401** `{"error":"unauthorized"}` with `WWW-Authenticate: Bearer`. It fails closed and doesn't say which. Only GET is routed; anything else gets the framework's 405. No session or cookie is read.
3. **Rate limit.** `IMPORT_PULL_RULE = { max: 600, windowSeconds: 3600 }`, keyed `imports.pull:pipeline` (one key, one pipeline), checked after the key passes, so a stranger can't use up the pipeline's allowance. Over it: **429** `{"error":"rate_limited"}` with `Retry-After` set to the window in seconds.
4. **Every response** carries `Cache-Control: no-store` and `Content-Type: application/json`.

### Rows

5. **`GET /api/data/v1/imports/{dataset}`**, where `dataset` is a key of `IMPORT_DATASETS`; anything else gets **404** `{"error":"unknown_dataset"}`.
6. **Parameters.** `since` (ISO 8601 timestamp with a zone, optional), `cursor` (opaque, optional), `limit` (1 to 5000, default 1000). Anything malformed gets **400** `{"error":"bad_request","detail":"…"}`. If `cursor` is given, `since` is ignored (the cursor carries the run's position).
7. **What's served.** Rows of this dataset whose batch is `ready` now, in `(updated_at, id)` order, strictly after the cursor's position, or with `updated_at >= since − 5 minutes`, or all of them with neither. The 5-minute overlap is the server's: a store transaction can wait up to 30 s for its lock and stamps transaction-start time, so a row can commit behind a watermark that's already been handed out. Silver dedupes on `_row_id`.
8. **Row shape: flat.** The dataset's own columns as keys, in the registry's order, values as stored, plus `_row_id` (number), `_batch_id`, `_period` (`YYYY-MM`), `_row_number`, `_updated_at` (ISO, microseconds). The underscore can't clash with a template column (6.12's headers are `a-z_` and none start with `_`; a registry test keeps it so).
9. **Page shape.** `{ "rows": [...], "next": "<absolute URL>" | null, "watermark": "<ISO>" | null }`. `next` is this URL with `cursor` set and `limit` kept, present when there are more rows (the read fetches `limit + 1`, so a run ending exactly on a page boundary doesn't need an empty extra page); ADF's pagination rule is `AbsoluteUrl` → `$.next`, ending when it's null. `watermark` is the largest `_updated_at` served across the run: carried inside the cursor and returned on the last page (null on earlier pages, and on an empty run it echoes `since`, or null without one). ADF stores it and passes it as `since` next time.
10. **The cursor** is base64url JSON `{ "t": "<updated_at as Postgres text, µs>", "i": <id>, "w": "<watermark>" }`. It's compared in SQL as `(updated_at, id) > (t::timestamptz, i)`, so no precision is lost. A cursor that doesn't decode or fails its shape check gets 400. It isn't signed: it only moves a reader through data the key already grants.
11. **A batch replaced mid-run** stops being served from its next page on. That's fine: it appears in withdrawals, and silver deletes all its rows.

### Withdrawals

12. **`GET /api/data/v1/imports/withdrawals`**, same parameters, auth, overlap, paging and page shape. It serves batches of any dataset whose `status` is `withdrawn` or `superseded`, ordered by `(updated_at, id)` on `import_batches`. Each entry is `{ "batch_id", "dataset", "period", "status", "changed_at" }` (`changed_at` = the batch's `updated_at`, µs). A batch can reappear (its `updated_at` moves when `collected_at` is stamped); deleting twice is harmless.
13. **The route order:** `withdrawals` is matched before `{dataset}`, and no dataset may be named `withdrawals` (registry test).

### collected_at

14. **Stamped on the page that serves a batch's last row.** After building a rows page, for each batch on it whose highest `row_number` (its `row_count + 1`) is on the page: `update import_batches set collected_at = now() where id = any(...) and collected_at is null`. It happens in the same request, before the response. If the update fails, the request fails (500) and the log records it; ADF retries the page.
15. **It moves the batch's `updated_at`** (the trigger). So if an uploader has the imports page open when the pipeline collects a batch, their withdraw is refused by 6.12's has-it-changed check, and they're asked to try again on the refreshed page. That's accepted as is.

### The log

16. **`import_pulls`** (new, migration 0039): `id` (bigint identity), `route` (`rows` / `withdrawals`), `dataset` (null for withdrawals), `since`, `cursor_at` (the cursor's `updated_at`, null on a first page), `row_count`, `status` (HTTP code), `created_at`. Updates refused by a `refuse_change()` trigger (0002) on `BEFORE UPDATE` only, since housekeeping deletes old rows. Index on `created_at`. Logged for every request that passes the key check, refusals over the rate limit and errors included; requests with a bad key aren't logged (a flood of them would fill the table; Vercel's logs still show them).
17. **Purged after 90 days** by `deleteExpiredRows`, which reports the count as `importPulls`.
18. **Data contract:** `import_pulls` with `copied: false`, `kind: append_only`, every column `keep` (nothing personal).

### Tests

19. **Unit:** key check (single and multiple hashes, wrong key, empty and missing env, a header without `Bearer`), cursor encode/decode (round trip, garbage, wrong shape), parameter parsing (`limit` bounds, `since` without a zone), row flattening, the registry rules in 8 and 13.
20. **Integration** (`*.int.test.ts`, real database), from phase.md's list: no key or a wrong key gets 401 and isn't logged; paging through `next` at a small `limit` reaches the end with every row once (no gaps, no duplicates, including rows sharing an `updated_at`); `since` returns only newer rows, and rows inside the overlap; withdrawn and superseded batches appear in withdrawals and drop out of the rows; `collected_at` is set on the page with the last row and only then, and not moved by a second pull; the 601st request in the hour gets 429; each request writes one `import_pulls` row; housekeeping removes logs over 90 days old.
21. **E2E:** 6.12's `e2e/imports.spec.ts` pulls the uploaded rows through the endpoint before it withdraws them: it calls `/api/data/v1/imports/marketing_spend` with `E2E_PIPELINE_KEY`, finds its batch's rows, and the page then shows "Collected". The step skips without the key, as the other secret-dependent tests do. `e2e.yml` passes `E2E_PIPELINE_KEY` from the repo's secrets.

### Set-up (Damion)

22. Run `pnpm pipeline-key` once for the test key: put the hash in `IMPORTS_PIPELINE_KEY_HASHES` for Vercel's Preview and Development environments and in `.env.local`, and the plain key in the repo's Actions secret `E2E_PIPELINE_KEY` and `.env.local`. Production gets its own key in 9.2. Run `db:migrate` for 0039 on `dev`.

## Left to the builder

- File layout under `src/server/imports/` (pure: auth, cursor, params, page shaping) and `src/server/data/` (queries, stamp, log), and how the two routes share a handler.
- Whether the rows query reads the batch status with a join or a subquery, as long as it uses the `(updated_at, id)` index.
- The `.env.example` section wording.

## Notes from the build

- **Where the code is:**
  - Pure: the key check (`src/server/imports/pipeline-auth.ts`), the cursor (`pipeline-cursor.ts`), the query string (`pipeline-params.ts`), the page shape (`pipeline-page.ts`), the shared handler (`pipeline-endpoint.ts`); `getPipelineKeyHashes` in `env.ts`; `IMPORT_PULL_RULE` in `rate-limit-rules.ts`.
  - Data: migration `0039_import_pulls.sql`; the page reads, the stamp and the log in `src/server/data/import-pull-rows.ts`; the purge in `deleteExpiredRows` (`job-rows.ts`).
  - Routes: `src/routes/api/data/v1/imports/$dataset.ts` and `withdrawals.ts`. Script: `pnpm pipeline-key` (`scripts/pipeline-key.ts`).
  - Tests: `src/server/imports/pipeline-*.test.ts`, `src/server/data/import-pull-rows.int.test.ts`, `src/routes/api/data/v1/imports/-imports.int.test.ts`, the constraint, housekeeping, app-role and env suites, `e2e/imports.spec.ts`.
- **Changed from the spec, or settled while building:**
  - **The cursor's id is a row's number or a batch's uuid** (decision 10 assumed a number): the withdrawals feed pages on `import_batches`, whose ids are uuids. A cursor from one feed used on the other is a 400 (checkpoint review).
  - **A cursor whose time can't exist** (31 February) is a 400, not a Postgres error (checkpoint review).
  - **`next` appears when more rows remain** (the read fetches `limit + 1`), not whenever a page is full.
  - **An unknown dataset's 404 isn't logged or counted** against the rate limit: the dataset is checked before both, since `import_pulls` only holds real datasets (decision 16 said every request past the key).
  - **The data helpers are `import-pull-rows.ts`**, outside the permissions completeness check like `job-rows.ts`: they have no actor; the pipeline key gates the route. The handler reaches the database through `pipelineDb()`.
- **Left as they are (minor, from the reviews):** a 400 for a bad `limit` logs `since` and the cursor as null; a missing `DATABASE_URL` is an unlogged 500; a `since` such as `2026-02-31T…` rolls to 3 March (ADF only sends watermarks it was given).
- **From the final review (minor, left):** a malformed entry in `IMPORTS_PIPELINE_KEY_HASHES` is dropped silently, so a bad paste shows only as 401s (check it when 9.2 sets the real key); `Bearer` is matched case-sensitively; the stamp doesn't re-check that the batch is still ready (the row was served while it was, so it was collected); the E2E's pull can stamp other ready batches uploaded on `dev` in its window.
- **For 9.3:** ADF must URL-encode a `+` in `since` as `%2B` (a `Z` time needs nothing). The watermark the last page returns is UTC at microseconds.

## Commit message

`feat: Azure Data Factory can collect each dataset's checked import rows, and the withdrawn and replaced batches, from a paged read-only endpoint behind a pipeline key, rate-limited and logged, stamping when each batch was collected`
