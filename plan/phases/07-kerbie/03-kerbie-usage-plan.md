# 7.3 Kerbie usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Kerbie turn writes one `ai_usage` row (tokens, model, latency, cost, page, don't-know, handoff; no text) and is paid for inside a per-subject message quota, a per-subject daily spend cap and a runtime global daily cap, reserved atomically before the model and settled after the stream.

**Architecture:**
- **Pure (`src/server/kerbie/`):** `cost.ts` (micros, worst case), `signals.ts` (don't-know, handoff), `page-ids.ts` (route-id allowlist from `routeTree.gen.ts?raw`); limits in `config.ts`.
- **Data (`src/server/data/`):** `ai-spend.ts` (reserve, settle, today's global spend); `kerbie-settings.ts` gains the daily cap (same 30 s cache as the switch). Migration 0042.
- **Route (`src/server/kerbie/chat.ts`):** validate → kill switch → session → burst rule → Turnstile → **reserve** → model → stream (a transform records TTFT and the signals) → `defer(settle)`.
- **Browser:** the panel sends `page`. **Scripts:** `kerbie:cap`, `kerbie:usage`.

**Tech Stack:** TanStack Start, `ai` 7.1.x (`streamText` `onFinish` / `onAbort` / `onError`, `totalUsage.inputTokenDetails`), Drizzle + Postgres, zod, Vitest (`vp test`: `unit`, `integration`, `component`), `@vercel/functions` `waitUntil`.

**Spec:** [03-kerbie-usage.md](03-kerbie-usage.md). D1…D16 (and D5a) are the spec's decisions.

## Global Constraints

- **No message text** in `ai_usage`, `ai_spend`, logs or audit rows. No IP or IP hash in `ai_usage` (the hashed subject lives only in `ai_spend.scope`, as in `rate_limits.key`).
- **Day** = London calendar day from the database clock: `(now() at time zone 'Europe/London')::date`. Never the app server's clock.
- **Money** is integer micro-dollars (`bigint`, USD × 1,000,000); `costUsd` results are rounded **up** with `Math.ceil`.
- **Limits (D5):** `KERBIE_LIMITS = { messagesPerDay: 50, personalCapMicros: 250_000 }` in `config.ts`; global cap default `5_000_000` in `kerbie_settings.daily_cap_micros` (check `> 0`). `KERBIE_BURST_RULE` (10 / 600 s) stays; `KERBIE_DAY_RULE` is deleted.
- **Refusals:** quota or personal cap → `429 { error: "daily_limit" }`; global cap → `503 { error: "unavailable" }`; a DB error in reserve → `502 failed`. A refused request writes no `ai_usage` row and leaves no reservation.
- **Route order (D10):** validate → kill switch → session → burst rule → Turnstile → reserve → model. The only DB writes before the first streamed chunk: session, rate limit, reservation.
- **Settle (D9):** one transaction: insert `ai_usage`; on both `ai_spend` rows `reserved_micros -= reserved`, `spent_micros += cost`. `turns` is counted at reserve, not settle. No usage reported → `cost = reserved`.
- **Project rules:** only `src/server/data/`, `src/server/db/`, `scripts/` and tests touch tables; stage files by name; every commit ends with `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>` and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; migrations that add unique indexes dedupe first (n/a here, both tables are new); no component tests or build while `vp dev` is up; never stage `plan/scope/`.

## Review Focus

1. **Two tabs send at the same moment with room for one turn.** Expect one stream and one `daily_limit`, and `reserved_micros` back to 0 after the stream. Pinned in Task 3 (`concurrent reserves at the cap: one wins`) and Task 4 (`two concurrent chats at the cap`).
2. **The customer presses Stop after the first words.** Expect the reservation released, `outcome = "aborted"`, a row written once (not twice from `onAbort` and the stream's end). Pinned in Task 4 (`an aborted stream settles once`).
3. **The model call fails before any word (502).** Expect the reservation settled, not left held all day. Pinned in Task 4 (`a provider error before the first word settles and is 502`).
4. **Management raises the cap on a day Kerbie has hit it.** Expect chat and `status` to reopen within 30 s. Pinned in Task 2 (`a raised cap reopens after the cache`) and Task 4 (`status is unavailable at the cap`).
5. **A tab opened before this release sends no `page`, or a crafted `page` (`/account/policies/abc?x=1`, a 2 KB string).** Expect the turn to work with `page = null`, never a 400 for a bad page beyond a length cap. Pinned in Task 1 (`pageIdOf`) and Task 4 (`an old panel without page still chats`).

---

### Task 1: Pure pieces: limits, cost, signals, page ids

**Files:**
- Modify: `src/server/kerbie/config.ts`, `src/server/kerbie/config.test.ts`
- Create: `src/server/kerbie/cost.ts`, `cost.test.ts`, `signals.ts`, `signals.test.ts`, `page-ids.ts`, `page-ids.test.ts`

**Interfaces:**
- Produces in `config.ts`: `KERBIE_LIMITS: { messagesPerDay: 50; personalCapMicros: 250_000 }`; `PREFIX_TOKENS_MAX = 3_500`.
- Produces in `cost.ts`: `toMicros(usd: number): number` (ceil); `worstCaseMicros(settings: ChatSettings, steps: number, inputBytes: number): number` = `steps × toMicros(costUsd(model, { cacheWrite: PREFIX_TOKENS_MAX, noCache: inputBytes, cacheRead: 0, output: maxOutputTokens }))`.
- Produces in `signals.ts`: `replySignals(text: string): { dontKnow: boolean; handoff: boolean }`: `dontKnow` = `text.includes(DONT_KNOW)`; `handoff` = text contains `helpHref` (the `mailto:` contact link).
- Produces in `page-ids.ts`: `pageIdOf(raw: unknown): string | null`: a string ≤ 200 chars that is exactly one of the `FileRoutesById` keys parsed from `#/routeTree.gen.ts?raw` (regex over the `interface FileRoutesById {` block), else `null`. `/__root__` is excluded.

- [ ] **Step 1: Failing tests.**
  - `cost.test.ts`: `toMicros rounds up` (`0.0000011` → `2`); `worst case on Sonnet, 1 step, 2,000 bytes` = `toMicros((3500×2.5 + 2000×2 + 600×10)/1e6)` = `18_750`; `3 steps is 3×`; `worst case covers any usage inside its bounds` (for each fixture `{noCache ≤ bytes, cacheRead+cacheWrite ≤ 3500, output ≤ 600}` on every priced model, `toMicros(costUsd(...)) ≤ worstCaseMicros(...)`).
  - `config.test.ts`: `PREFIX_TOKENS_MAX covers the prompt and knowledge` (`(SYSTEM_PROMPT.length + KNOWLEDGE.length) / 4 < PREFIX_TOKENS_MAX`).
  - `signals.test.ts`: exact `DONT_KNOW` → dontKnow; `DONT_KNOW` inside a longer reply → dontKnow; a reply with `[Contact us](mailto:hello@kerb.opsedsolutions.com)` → handoff; a reply linking `/reviews` only → neither.
  - `page-ids.test.ts`: `/` and `/account/policies/$policyId` (or whichever real param route exists) pass; `/account/policies/abc-123`, `/reviews?x=1`, `"x".repeat(201)`, `42`, `undefined` → `null`; `/__root__` → `null`.
- [ ] **Step 2:** `vp test src/server/kerbie/` → the new tests FAIL.
- [ ] **Step 3:** implement the four files.
- [ ] **Step 4:** `vp test src/server/kerbie/` → PASS.
- [ ] **Step 5: Commit** `feat(kerbie): limits, worst-case cost, reply signals and page ids`.

### Task 2: Migration 0042 and the runtime cap

**Files:**
- Modify: `src/server/db/schema/platform.ts`, `src/server/db/data-contract.ts`, `src/server/db/app-role.int.test.ts`, `src/server/audit/actions.ts`, `src/server/data/kerbie-settings.ts`, `src/server/data/kerbie-settings.int.test.ts`, `src/server/data/permissions.int.test.ts` (allowlist `!./ai-spend.ts` beside `kerbie-settings.ts`)
- Create: `drizzle/0042_ai_usage.sql` (via `vp run db:generate -- --name ai_usage`) and its snapshot

**Interfaces:**
- Produces tables (D1, D6, D5a): `aiUsage` (columns exactly as D1; checks on `actor in ('guest','customer','staff')`, `task in ('chat')`, `outcome in ('ok','length','aborted','error')`, all counts ≥ 0; indexes `ai_usage_user_day_idx (user_id, day)`, `ai_usage_day_idx (day)`; `user_id` FK `on delete set null`); `aiSpend` (`scope`, `day`, `reserved_micros`, `spent_micros`, `turns`, PK `(scope, day)`, checks ≥ 0); `kerbie_settings.daily_cap_micros bigint not null default 5000000` check `> 0`.
- Produces audit action `"kerbie.cap_changed"` (`entityType: "kerbie_settings"`, description "Kerbie's global daily spend cap was changed").
- Produces in `kerbie-settings.ts`: `getKerbieSettings(now?: number): Promise<{ enabled: boolean; dailyCapMicros: number }>` (one cached read, fails closed to `{ enabled: false, dailyCapMicros: 0 }`, failure not cached); `isKerbieEnabled` becomes a wrapper; `setKerbieDailyCap(capMicros: number, by: string, keys?: AuditKeys): Promise<{ before: number; after: number }>` (one transaction with the audit row, `changes: { dailyCapMicros: { before, after } }`).
- Data contract: both new tables `copied: false` (ADF export is Phase 9); `ai_usage` `kind: "append"`-style per the file's conventions, `ai_spend` mutable.

- [ ] **Step 1: Failing tests** in `kerbie-settings.int.test.ts`: `the cap defaults to 5,000,000`; `setKerbieDailyCap writes the row and a kerbie.cap_changed audit row with before and after`; `a raised cap reopens after the cache` (read at t, set, read at t+29 s → old, t+31 s → new); `a failed read is off with cap 0 and isn't cached`. `app-role.int.test.ts`: `ai_usage: ["INSERT","SELECT","UPDATE","DELETE"]` (UPDATE for closure nulling, DELETE for housekeeping), `ai_spend: ["INSERT","SELECT","UPDATE","DELETE"]`.
- [ ] **Step 2:** schema, `vp run db:generate -- --name ai_usage`, read the SQL (the London `day` default is `((now() at time zone 'Europe/London'))::date`), apply to the test database per the repo's integration setup; tests FAIL on the missing functions.
- [ ] **Step 3:** implement; `vp test src/server/data/kerbie-settings.int.test.ts src/server/db/app-role.int.test.ts src/server/data/permissions.int.test.ts` → PASS.
- [ ] **Step 4: Commit** `feat(kerbie): ai_usage, ai_spend and a runtime daily cap (0042)`.

### Task 3: Reserve and settle

**Files:**
- Create: `src/server/data/ai-spend.ts`, `src/server/data/ai-spend.int.test.ts`

**Interfaces:**
- Consumes: Task 1 `toMicros`; Task 2 tables.
- Produces:
  - `type ReserveResult = { ok: true; reservedMicros: number; day: string } | { ok: false; refusal: "daily_limit" | "unavailable" }` (`day` is the London date the reservation was made on)
  - `reserveTurn(db: Db, input: { subject: string; amountMicros: number; personalCapMicros: number; globalCapMicros: number; messagesPerDay: number }): Promise<ReserveResult>`: one transaction, subject row first then `global`, each the D7 conditional upsert. The subject's `where` also requires `turns < messagesPerDay` and its `set` adds `turns = turns + 1`; the global row adds `turns + 1` with no turn limit. A fresh insert above its cap is refused (insert via `select … where amount <= cap` so an empty day can't exceed it). No row from the subject → `daily_limit`; none from global → roll back, `unavailable`.
  - `interface TurnUsage { userId: string | null; actor: "guest" | "customer" | "staff"; model: string; inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number; steps: number; tools: string[]; ttftMs: number | null; latencyMs: number; costMicros: number; reservedMicros: number; outcome: "ok" | "length" | "aborted" | "error"; page: string | null; dontKnow: boolean; handoff: boolean }`
  - `settleTurn(db: Db, at: { subject: string; day: string }, usage: TurnUsage): Promise<void>`: one transaction (insert + two updates). It settles against the reservation's `day`, so a turn reserved at 23:59:59 releases the right rows; the `ai_usage.day` column takes the same value. `greatest(0, reserved_micros - x)` as a guard.
  - `globalSpendToday(db: Db): Promise<{ spentMicros: number; reservedMicros: number }>`.

- [ ] **Step 1: Failing tests:** `reserve then settle: reserved back to 0, spent = cost, turns 1, one ai_usage row`; `the 51st turn is daily_limit`; `personal cap: spent 240,000 + 18,750 → daily_limit, no rows changed`; `global cap → unavailable and the subject row is unchanged`; `an amount above the cap on an empty day is refused`; `concurrent reserves at the cap: one wins` (two `reserveTurn` via `Promise.all` on separate connections with room for one → exactly one `ok`); `guest and customer subjects get separate rows; two calls with the same ip subject share one`; `settle uses the reserve's day`.
- [ ] **Step 2:** FAIL → implement → `vp test src/server/data/ai-spend.int.test.ts` PASS.
- [ ] **Step 3: Checkpoint review:** dispatch a Sonnet reviewer on Tasks 2–3 (the SQL, the transaction boundaries, the concurrency test really using two connections). Fix what's real.
- [ ] **Step 4: Commit** `feat(kerbie): reserve a turn's worst case and settle it to the real cost`.

### Task 4: Wire the route

**Files:**
- Modify: `src/server/kerbie/chat.ts`, `src/server/kerbie/request.ts`, `src/server/kerbie/request.test.ts`, `src/server/data/rate-limit-rules.ts` (delete `KERBIE_DAY_RULE`), `src/routes/api/kerbie/-kerbie.int.test.ts`, `src/routes/api/kerbie/chat.ts` (pass `defer: waitUntil`)
- Create: `src/server/kerbie/usage.ts` (builds `TurnUsage` from the SDK's result; pure, with `usage.test.ts`)

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `ChatRequest` ok branch gains `page: string | null` (schema accepts optional `page: z.unknown()`; `pageIdOf` maps it, never refuses); `ChatDeps` gains `defer?: (work: Promise<unknown>) => void` (default `waitUntil`) and `db?: Db`; `handleStatus` returns `available: false` when `globalSpendToday.spent + reserved >= dailyCapMicros`, with `globalSpendToday` cached 30 s like the settings (a failed read isn't cached and reads as available, since the chat route's reserve is the real guard). The reservation amount is `worstCaseMicros(KERBIE_CHAT, 1, inputBytes)` where `inputBytes` = UTF-8 byte length of the validated messages' text parts. A failed settle logs `console.error("[kerbie] settle failed", { name })` only.
- `usage.ts`: `turnUsage(input: { totalUsage: LanguageModelUsage | null; steps: number; finishReason: string | null; aborted: boolean; errored: boolean; reservedMicros: number; model: string; … }): TurnUsage`. Null usage → `costMicros = reservedMicros`; outcome `aborted` > `error` > `length` (`finishReason === "length"`) > `ok`.

- [ ] **Step 1: Failing tests** in `-kerbie.int.test.ts` (mock model, real Postgres, `defer` collects promises and the test awaits them): `a turn writes one ai_usage row and settles both spend rows`; `the row holds no message text` (known phrase absent from every column; `console` spies see no phrase); `only session, rate limit and reservation write before the first chunk` (query-log assertion via the test DB logger); `over the quota → 429 daily_limit, model not called`; `personal cap → 429, model not called, no reservation left`; `global cap → 503 unavailable, subject row unchanged`; `two concurrent chats at the cap: one streams, one daily_limit`; `an aborted stream settles once` (abort after first chunk → one row, `aborted`, reserved 0); `a provider error before the first word settles and is 502`; `status is unavailable at the cap`; `an old panel without page still chats` (`page` null); `a bot that fails Turnstile reserves nothing`; `a failed settle logs no text and leaves the reservation held` (db stub throws on settle); `page, dontKnow and handoff are recorded` (mock reply containing `DONT_KNOW` and the contact link, `page: "/reviews"`). Remove the 7.2 test that the 101st message is `daily_limit` via `KERBIE_DAY_RULE`. `usage.test.ts`: null usage charges the reservation; outcome precedence; cache tokens map from `inputTokenDetails`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implement. Settle exactly once through a `settleOnce` guard fed by `streamText`'s `onFinish`, `onAbort`, `onError` and the `firstWordsOrError` failure path. TTFT, the final text and the signals come from the transform that already wraps the stream (extend `signOnFinish` or add a sibling); the text is dropped after `replySignals`. `latencyMs` = request start → settle. `steps` = `totalUsage`'s step count (1 today).
- [ ] **Step 4:** `vp test src/server/kerbie/ src/routes/api/kerbie/` → PASS; `vp check`.
- [ ] **Step 5: Checkpoint review:** Sonnet reviewer on Task 4 (settle-once under abort/error races, nothing written before first chunk, no text leaks).
- [ ] **Step 6: Commit** `feat(kerbie): the chat route reserves before the model and logs usage after the stream`.

### Task 5: The panel sends its page

**Files:**
- Modify: `src/features/kerbie/Panel.tsx`, `src/features/kerbie/kerbie.browser.test.tsx`

**Interfaces:**
- The transport's body gains `page`: the last match's `routeId` from `useRouterState({ select: (s) => s.matches.at(-1)?.routeId })`, read at send time through a ref.

- [ ] **Step 1: Failing test:** `the panel sends page with the current route id` (intercept the fetch body on a route with a param; assert `page` is the route id, not the URL).
- [ ] **Step 2:** FAIL → implement → `vp test --project component src/features/kerbie/` PASS (no `vp dev` running).
- [ ] **Step 3: Commit** `feat(kerbie): the panel tells the server which page a question came from`.

### Task 6: Account closure and housekeeping

**Files:**
- Modify: `src/server/data/account.ts` (`closeAccountRows`), `src/server/data/job-rows.ts` (`deleteExpiredRows` and its `ExpiredRows` type), their int tests (`account.int.test.ts` or `run-closures.int.test.ts`, `src/server/jobs/daily.int.test.ts` wherever `deleteExpiredRows` counts are asserted)

- [ ] **Step 1: Failing tests:** `closure nulls ai_usage.user_id and deletes the user's ai_spend rows` (exact `scope = 'user:<id>'`; another user's rows and `global` untouched); `housekeeping deletes ai_spend older than 7 days and ai_usage older than 13 months only` (boundary rows on each side).
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(kerbie): usage survives account closure without the person, and expires`.

### Task 7: `kerbie:cap` and `kerbie:usage`

**Files:**
- Create: `scripts/kerbie-cap.ts`, `scripts/kerbie-usage.ts`, `src/server/data/ai-usage-report.ts`, `src/server/data/ai-usage-report.int.test.ts`
- Modify: `package.json` (`"kerbie:cap": "node scripts/kerbie-cap.ts"`, `"kerbie:usage": "node scripts/kerbie-usage.ts"`)

**Interfaces:**
- `kerbie-cap.ts`: same shell/env/audit-keys/database-host preamble and module runner as `kerbie-switch.ts`. `vp run kerbie:cap -- 10` → `setKerbieDailyCap(10_000_000, os.userInfo().username, keys)` and prints before → after; no argument → prints the cap and `globalSpendToday`. Refuses non-positive or non-numeric dollars.
- `ai-usage-report.ts`: `usageReport(db: Db, days: number): Promise<UsageDay[]>`, one row per London day with `turns, costMicros, avgCostMicros, p95CostMicros, cacheReadShare, ttftP50, ttftP95, outcomes: Record<outcome, number>, dontKnowRate, handoffRate, topPages: { page, turns, dontKnowRate }[]` (top 10 by turns), computed in SQL (`percentile_cont`).
- `kerbie-usage.ts`: `--days N` (default 7) prints the days as a table plus today's global spend against the cap.

- [ ] **Step 1: Failing test** `ai-usage-report.int.test.ts`: seeded rows over two days → the expected turns, cost sums, rates and top page.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3:** run `vp run kerbie:cap` (no argument) and `vp run kerbie:usage` against `dev` **only after 0042 is applied there** (ask Damion before migrating `dev`: it is staging). Otherwise note "scripts run locally against the test DB only" for the PR.
- [ ] **Step 4: Commit** `feat(kerbie): kerbie:cap sets the daily cap and kerbie:usage reports the spend`.

### Task 8: Plan documents and the PR

**Files:**
- Modify: `plan/phases/07-kerbie/phase.md` (D15: the 7.3 row, the "Fast" and "No DB bottleneck" bars, the testing table's 7.3 rows; 7.3 status `done` in the PR), `plan/phases/07-kerbie/03-kerbie-usage.md` (status), `plan/build-plan.md` (tick 7.3), `.env.example` only if a new variable appeared (none expected)
- Not staged: `plan/scope/kerbie-foundation/architecture.md`, `cost.md`, `operations.md` (D15 corrections by hand, local only)

- [ ] **Step 1:** edit the docs; update the local scope docs.
- [ ] **Step 2:** `vp check`, `vp test` (all projects, no `vp dev` running), `vp build`, `vp run kerbie:bundle-check` → all pass.
- [ ] **Step 3:** final whole-branch review (Sonnet reviewer), fix what's real.
- [ ] **Step 4: Commit** `docs: 7.3 marked done; phase 7 without stored threads or summaries`; push; open the PR into `staging` per `plan/git-workflow.md` (template sections, done-markers, the After-merge list from the spec: migrate `dev`, set the cap, Console monthly limit and auto-reload).
