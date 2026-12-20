# 7.6 Kerbie models per role: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each role (guest, customer) gets its own chat model, chosen from measured eval runs, with an optional same-provider fallback that answers when the main model fails before its first chunk.

**Architecture:** `config.ts` gains `KERBIE_MODELS` (main, fallback, first-chunk timeout per role). `buildKerbieCall` wraps the role's main model in a new `LanguageModelV4` wrapper (`fallback-model.ts`) when the role has a fallback. The wrapper stamps every stream with the id of the model that actually answered, so the route costs each step at its own model's price and records `fell_back` in `ai_usage`. The eval gains `--role`, a per-role bar and per-step timings. Paid runs then pick the models, and the results go in `eval-models-7.6.md`.

**Tech Stack:** AI SDK 7.1.5 (`ai`, `@ai-sdk/provider` 4.0.40 `LanguageModelV4`, `@ai-sdk/anthropic`), Drizzle + drizzle-kit, Vitest via `vp test`, Postgres 18, GitHub Actions.

**Spec:** [06-kerbie-models.md](06-kerbie-models.md) (approved 18 Dec 2026). Read it with this plan. "Decision N" below means that spec's decision N.

## Global Constraints

- No file outside `src/server/kerbie/config.ts` names a chat model id (decision 1). Tests and scripts read ids from `KERBIE_MODELS` or `PRICES`.
- Effort `low` and `maxOutputTokens` 600 for every chat model. Thinking comes from `THINKING_OFF` only.
- Fall back only on 408, 429, 5xx (529 included), network errors, or the wrapper's own first-chunk timeout. Never on another 4xx, never after the first content chunk, never when the request's own abort signal fired.
- A content chunk is any stream part except `stream-start`, `response-metadata`, `raw`, `error` and `finish`.
- The route keeps `timeout: { firstChunkMs: 8_000, totalMs: 30_000 }`. `maxRetries` goes from 1 to 0.
- Logs never hold message text. The fallback log line is `[kerbie] fell back` with `{ from, to, name, status }`.
- Money stays integer micro-dollars, rounded up (`toMicros`).
- Migration 0045 is `ai_usage.fell_back boolean not null default false`, generated with `vp run db:generate -- --name ai_usage_fell_back`.
- CI never makes a paid AI call. Paid runs happen only in Task 7 and Task 8, by hand, and through `kerbie-eval.yml`.
- `vp` directly, never `npx`. Browser tests are the `component` project. Don't run tests or a build while `vp dev` is up.
- Git: stage files by name. Every commit ends with both trailers:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>` and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Untracked old results in `evals/kerbie/results/` (`2026-12-17T23-*`) are Damion's. Don't stage or delete them.

## Review Focus

1. **Anthropic reports a dated model id** (e.g. `claude-sonnet-5-5-20261201`) in `response-metadata` when the model is unwrapped. Costing must still find the price, not throw inside settle. Pinned by `modelKey` tests in Task 1.
2. **The customer closes the panel while the main model is still silent.** The wrapper must not start a fallback call for an aborted request. Pinned in Task 2.
3. **Anthropic's in-stream overload** arrives as an `error` part whose `error` is a plain object (`{ type: "overloaded_error", … }`), not an `APICallError`. It must fall back. Pinned in Task 2.
4. **Both models fail.** The fallback's error passes through, the route returns `failed` (502), and the turn settles once, billed nothing. Pinned in Task 4.
5. **Previews and E2E use the mock** (`modelId: "kerbie-mock"`, no price). Its turns must cost at the role's main model and record `fell_back = false`. Pinned in Task 3.

---

### Task 1: Models per role in config

**Files:**
- Modify: `src/server/kerbie/config.ts`
- Modify: `src/server/kerbie/config.test.ts`, `src/server/kerbie/cost.test.ts`, `src/server/kerbie/call.test.ts` (replace `KERBIE_CHAT`)
- Modify: `scripts/kerbie-live-check.ts`, `scripts/kerbie-ttft.ts` (replace `KERBIE_CHAT` with `roleModels("guest").main`, or `"customer"` under `--customer`)

**Interfaces:**
- Produces:
  ```ts
  export const KERBIE_MODELS = {
    guest: { main: "claude-sonnet-5-5", fallback: null, firstChunkMs: null },
    customer: { main: "claude-sonnet-5-5", fallback: null, firstChunkMs: null },
  } as const satisfies Record<"guest" | "customer", { main: string; fallback: string | null; firstChunkMs: number | null }>;
  export interface RoleModels { main: ChatSettings; fallback: ChatSettings | null; firstChunkMs: number | null }
  export function roleModels(role: "guest" | "customer", override?: string): RoleModels;
  export function modelKey(modelId: string, otherwise: string): string;
  ```
  `chatSettingsFor(model)` stays (now built from a private `CHAT_DEFAULTS` = provider, effort, maxOutputTokens). `KERBIE_CHAT` is removed. `THINKING_OFF` is exported for the test.
- Today's values on purpose: behaviour doesn't change until Task 8 sets the measured models.

- [ ] **Step 1: Write the failing tests** in `config.test.ts` (replace the `KERBIE_CHAT` block):
  - `"every model in KERBIE_MODELS has a thinking setting and a price"`: for each role, for `main` and non-null `fallback`, `expect(THINKING_OFF[id]).toBeDefined()` and `expect(PRICES[id]).toBeDefined()`.
  - `"roleModels gives each role its configured models, with effort low and 600 tokens"`: `roleModels("guest").main.model === KERBIE_MODELS.guest.main`; same for customer; `.main.effort === "low"`, `.main.maxOutputTokens === 600`; `.fallback` is `null` when config says `null`, else `chatSettingsFor(fallback)`; `firstChunkMs` equals config.
  - `"an override is the eval's: that model, no fallback, no timeout"`: `roleModels("customer", "claude-haiku-5-5")` toEqual `{ main: chatSettingsFor("claude-haiku-5-5"), fallback: null, firstChunkMs: null }`.
  - `"modelKey finds the price key for a dated id and falls back otherwise"`: `modelKey("claude-sonnet-5-5", "x") === "claude-sonnet-5-5"`; `modelKey("claude-sonnet-5-5-20261201", "x") === "claude-sonnet-5-5"`; `modelKey("kerbie-mock", "claude-haiku-5-5") === "claude-haiku-5-5"`; `modelKey("claude-sonnet-5-50", "x") === "x"` (prefix must end at a `-`).
  - Keep the existing judge test, comparing `KERBIE_JUDGE.model` against both roles' mains.
- [ ] **Step 2: Run** `vp test run src/server/kerbie/config.test.ts`. Expected: FAIL (`KERBIE_MODELS` not exported).
- [ ] **Step 3: Implement** in `config.ts`. `modelKey` returns `modelId` if it's a `PRICES` key, else the longest `PRICES` key `k` where `modelId.startsWith(k + "-")`, else `otherwise`.
- [ ] **Step 4: Replace `KERBIE_CHAT`** in `cost.test.ts` and `call.test.ts` with `roleModels("guest").main`, and in the two scripts as above. `vp check` must show no reference to `KERBIE_CHAT` outside `chat.ts`, the eval runner and the int test (Tasks 3 to 5 replace those).
- [ ] **Step 5: Run** `vp test run src/server/kerbie`. Expected: PASS, except anything in `chat.ts`'s import chain, which Task 4 fixes. If `chat.ts` no longer compiles, leave a temporary `const KERBIE_CHAT = roleModels("guest").main` in `chat.ts` only, removed in Task 4.
- [ ] **Step 6: Commit** `feat(kerbie): models per role in config (7.6)`.

### Task 2: The fallback wrapper

**Files:**
- Create: `src/server/kerbie/fallback-model.ts`
- Test: `src/server/kerbie/fallback-model.test.ts` (uses `MockLanguageModelV4` and `simulateReadableStream` from `ai/test`, as `topics.test.ts` does)

**Interfaces:**
- Consumes: `ChatSettings["thinking"]` from Task 1.
- Produces:
  ```ts
  export interface FallbackModelOptions {
    main: LanguageModelV4; mainId: string;
    fallback: LanguageModelV4; fallbackId: string;
    fallbackThinking: ChatSettings["thinking"];
    /** The main model's own first-content-chunk limit; null = errors only */
    firstChunkMs: number | null;
    /** Defaults to console.error("[kerbie] fell back", info) */
    log?: (info: { from: string; to: string; name: string; status: number | null }) => void;
  }
  export function createFallbackModel(options: FallbackModelOptions): LanguageModelV4;
  export function isRetryable(error: unknown): boolean;
  ```
  The wrapper's `modelId` is `mainId`, `provider` and `supportedUrls` are the main's. Every stream it returns has a `response-metadata` part with `modelId` set to the id of the model that answered (`mainId` or `fallbackId`), right after `stream-start`, and any later `response-metadata` part has its `modelId` rewritten to the same id. `doGenerate` returns `response.modelId` likewise. Task 3 relies on this.

- [ ] **Step 1: Write the failing tests:**
  - `isRetryable`: true for `APICallError` with status 408, 429, 500, 503, 529; false for 400, 401, 404; true for a `TypeError("fetch failed")`; true for `{ type: "overloaded_error" }`, `{ type: "api_error" }`, `{ type: "rate_limit_error" }`, and `{ error: { type: "overloaded_error" } }`; false for an `Error` named `AbortError`.
  - `"falls back when the main call throws a 529"`: main `doStream` rejects with `APICallError` 529. The stream's text is the fallback's, its `response-metadata.modelId` is `fallbackId`, and `log` was called once with `{ from: mainId, to: fallbackId, status: 529 }`.
  - `"falls back on an overloaded error part before any content"`: main streams `stream-start`, then `{ type: "error", error: { type: "overloaded_error" } }`. Fallback answers.
  - `"swaps in the fallback's thinking setting"`: called with `providerOptions.anthropic = { thinking: { type: "between_tools" }, effort: "low" }` and `fallbackThinking: "disabled"`. The fallback's `doStream` received `{ thinking: { type: "disabled" }, effort: "low" }`, and the main received the original.
  - `"never falls back after the first content chunk"`: main streams `text-start`, `text-delta "Hi"`, then an `error` part (503). The output contains "Hi" and the error part; the fallback's `doStream` was not called.
  - `"passes a 400 through"`: main rejects with `APICallError` 400. `doStream` rejects with that error; the fallback isn't called.
  - `"falls back when the main is silent past firstChunkMs"`: `firstChunkMs: 50`; main streams `stream-start` then waits 500 ms. Fallback answers, and the main call's `abortSignal` is aborted.
  - `"doesn't fall back when the request itself is aborted"`: the caller's `abortSignal` aborts while the main is silent. No fallback call; the stream errors or ends without content.
  - `"passes the fallback's own failure through"`: both reject with 529. `doStream` rejects with the fallback's error.
  - `"stamps the main model's id when the main answers"`: main answers with a provider `response-metadata` of `modelId: "claude-sonnet-5-5-20261201"`. Every `response-metadata` part in the output has `modelId === mainId`.
  - `"doGenerate falls back on a 503 and reports the fallback's id"`.
- [ ] **Step 2: Run** `vp test run src/server/kerbie/fallback-model.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** `doStream`: link a fresh `AbortController` to `options.abortSignal`; call the main with it; read parts into a buffer until the first content chunk, an `error` part, `finish`, or the end; race that against the `firstChunkMs` timer (none when `null`). Fall back when the call rejected, an `error` part came first, or the timer won, and in each case only if `isRetryable` (the timer counts as retryable) and `options.abortSignal` isn't aborted. On fallback, cancel the main's reader and abort its controller. Otherwise return a stream that replays the buffer and then pipes the rest, with the `modelId` stamping above. A main that ends or finishes with no content passes through unchanged (no fallback).
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(kerbie): a same-provider fallback model wrapper (7.6)`.

### Task 3: Per-step costing and the role's reservation

**Files:**
- Modify: `src/server/kerbie/cost.ts`, `src/server/kerbie/cost.test.ts`
- Modify: `src/server/kerbie/usage.ts`, `src/server/kerbie/usage.test.ts`
- Modify: `src/server/data/ai-spend.ts` (`TurnUsage` gains `fellBack?: boolean`)

**Interfaces:**
- Consumes: `RoleModels`, `modelKey` (Task 1).
- Produces:
  ```ts
  // cost.ts
  export function turnReserveMicros(models: RoleModels, steps: number, inputBytes: number, prefixTokens: number, toolResultTokens?: number): number;
  // usage.ts
  export interface StepModel { modelId: string; usage: LanguageModelUsage }
  // TurnEnd gains: stepModels?: readonly StepModel[]
  // TurnContext: `model` is renamed `mainModel` (the role's configured main id)
  export function stepModelsOf(steps: readonly { response: { modelId: string }; usage: LanguageModelUsage }[]): StepModel[];
  ```
  `turnUsage` returns `model` = `modelKey` of the last step's id (or `mainModel` with no steps) and `fellBack` = some step's key `!== mainModel`.

- [ ] **Step 1: Write the failing tests:**
  - cost: `"the reservation is the larger of the two models' worst cases"`: with `{ main: chatSettingsFor(sonnet), fallback: chatSettingsFor(haiku), firstChunkMs: null }`, `turnReserveMicros(...) === worstCaseMicros(sonnet settings, ...)`; swap main and fallback, same value; with `fallback: null` it equals the main's worst case.
  - usage: `"costs each step at its own model's price"`: two `stepModels`, one Sonnet and one Haiku, each with known tokens. `costMicros === toMicros(costUsd(sonnet, a)) + toMicros(costUsd(haiku, b))`, `model === haiku` (last step), `fellBack === true` when `mainModel` is Sonnet.
  - usage: `"a dated id costs at its model and isn't a fallback"`: step id `"claude-sonnet-5-5-20261201"`, `mainModel` Sonnet: `model === "claude-sonnet-5-5"`, `fellBack === false`.
  - usage: `"the mock's turns cost at the role's main model"` (Review Focus 5): step id `"kerbie-mock"`: `model === mainModel`, `fellBack === false`, cost at the main's price.
  - usage: `"no steps and no usage still charges the reservation less the topic share"` (today's rule, unchanged).
  - Existing `usage.test.ts` cases switch `model:` to `mainModel:` and keep their expected values.
- [ ] **Step 2: Run** `vp test run src/server/kerbie/cost.test.ts src/server/kerbie/usage.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Cost with `stepModels` present = sum over steps of `toMicros(costUsd(modelKey(id, mainModel), tokens(usage)))`. Without them, today's rule at `mainModel`. Token columns stay turn totals from `end.usage`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(kerbie): cost each step at the model that answered, reserve for the dearer one (7.6)`.

### Task 4: The route, `fell_back`, and the usage report

**Files:**
- Modify: `src/server/db/schema/platform.ts` (`aiUsage.fellBack: boolean().notNull().default(false)`)
- Create: `drizzle/0045_ai_usage_fell_back.sql` and its `meta/` snapshot, via `vp run db:generate -- --name ai_usage_fell_back`
- Modify: `src/server/kerbie/call.ts`, `src/server/kerbie/call.test.ts`
- Modify: `src/server/kerbie/chat.ts`
- Modify: `src/routes/api/kerbie/-kerbie.int.test.ts`
- Modify: `src/server/data/ai-usage-report.ts` (+ its int test), `scripts/kerbie-usage.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces: `KerbieCall` gains `models: RoleModels`. `buildKerbieCall(actor, { model?, sources?, headers?, now? })` keeps its signature; `model` (the eval's) maps to `roleModels(role, model)`. `UsageDay` gains `fellBack: number`.

- [ ] **Step 1: Write the failing tests:**
  - `call.test.ts`: `"each role gets its configured main model"`: `buildKerbieCall(null).models.main.model === KERBIE_MODELS.guest.main`, and with a customer actor `=== KERBIE_MODELS.customer.main`. `"a role with a fallback gets the wrapper, one without gets the bare model"`: for each role, `call.model.modelId === models.main.model`, and `isFallbackModel(call.model) === (models.fallback !== null)`. `isFallbackModel(model: unknown): boolean` is a brand check exported from `fallback-model.ts` (add it in this task). The test reads config as it is; it doesn't mock `KERBIE_MODELS`. `"providerOptions carry the main model's thinking"`.
  - int test, `"provider error → the fallback model answers"` (phase.md row): `deps.model = createFallbackModel({ main: scripted([{ type: "error", error: new APICallError({ message: "Overloaded", url: "x", requestBodyValues: {}, statusCode: 529 }) }]), mainId: KERBIE_MODELS.guest.main, fallback: createMockKerbieModel({ delayMs: 0 }), fallbackId: <the PRICES key that isn't the guest main>, fallbackThinking: THINKING_OFF[that id], firstChunkMs: null, log: () => {} })`. Response 200, the SSE text is `MOCK_REPLY`, and the `ai_usage` row has `fell_back = true` and `model` = the fallback id.
  - int test, `"both models fail → 502, settled once, nothing billed"` (Review Focus 4): both scripted to 529. Status 502; exactly one `ai_usage` row, `outcome = 'error'`, `cost_micros = 0`; the reservation released.
  - int test, `"a guest's row records the guest model and a customer's the customer model"`: with the mock, guest row `model = KERBIE_MODELS.guest.main`, customer row `= KERBIE_MODELS.customer.main`, both `fell_back = false`.
  - int test: the existing reservation assertions (`worstCaseMicros(KERBIE_CHAT, …)` at lines ~613, ~982, ~1164) become `turnReserveMicros(roleModels(role), …)`.
  - `ai-usage-report.int.test.ts`: `"counts fallbacks per day"`: two chat rows, one `fell_back`; `fellBack === 1`.
- [ ] **Step 2: Run** `vp test run src/server/kerbie/call.test.ts` (FAIL), then `vp run db:test:up` and `vp test run --project integration src/routes/api/kerbie src/server/data/ai-usage-report.int.test.ts` (FAIL).
- [ ] **Step 3: Implement.**
  - Schema column, then `vp run db:generate -- --name ai_usage_fell_back`. Check the SQL is exactly one `ALTER TABLE "ai_usage" ADD COLUMN "fell_back" boolean DEFAULT false NOT NULL;`.
  - `call.ts`: `models = roleModels(role, options.model)`; with the mock, the mock as today; else `anthropic(main)`, wrapped by `createFallbackModel` when `models.fallback` is non-null (with `firstChunkMs: models.firstChunkMs`). `providerOptions` from `models.main`.
  - `chat.ts`: reserve with `turnReserveMicros(call.models, …)`; `maxOutputTokens: call.models.main.maxOutputTokens`; `maxRetries: 0`; settle with `mainModel: call.models.main.model` and `stepModels: stepModelsOf(…)` from `event.steps` in `onFinish` and `onAbort`, and from `finishedSteps` in `settleOnFailure` (store whole step results there). Remove `KERBIE_CHAT`.
  - Report: `count(*) filter (where fell_back)::int as fell_back` in the day query; `kerbie:usage` prints `fallbacks N` on the outcomes line.
- [ ] **Step 4: Run** the Step 2 commands and `vp test run src/server/kerbie`. Expected: PASS. Then the full unit + integration suites: `vp test run --project unit --project integration`. Expected: PASS.
- [ ] **Step 5: Migrate dev** (also staging): `vp run db:migrate`, and confirm with a `select fell_back from ai_usage limit 1` through a temporary `.q-tmp.mjs` in the project root, deleted after.
- [ ] **Step 6: Commit** schema, migration, meta, and the files above: `feat(kerbie): route uses each role's models and records a fallback (7.6)`.

**Checkpoint review (Sonnet):** after Task 4, one reviewer reads Tasks 2 to 4's diff against decisions 5 to 8 and this plan's Review Focus.

### Task 5: The eval: roles, the bar, timings

**Files:**
- Modify: `evals/kerbie/runner.ts`, `evals/kerbie/summary.ts`, `evals/kerbie/summary.test.ts`, `evals/kerbie/report.ts`, `evals/kerbie/report.test.ts`
- Modify: `scripts/kerbie-eval.ts`, `scripts/kerbie-rescore.ts`
- Modify: `evals/kerbie/cases/dont-know.json` (add K106, K107, K108 with `"actor": "customer"`)

**Interfaces:**
- Consumes: `roleModels`, `KERBIE_MODELS` (Task 1). The eval calls `buildKerbieCall(actor, { model, sources })` with `model` = the case role's main when no `--model` is given, so it never goes through the wrapper (decision 9).
- Produces:
  ```ts
  // runner.ts
  export function caseRole(c: EvalCase): "guest" | "customer"; // c.actor ?? "guest"
  export async function runEval(cases, onCase?, model?: string): Promise<CaseResult[]>; // model undefined = each case's role main
  // RunResult gains: model: string; firstChunkMs: number[] (one per step)
  // summary.ts
  export const BAR = { answers: 0.9, "dont-know": 0.9 } as const;
  export interface RoleSummary {
    cases: number;
    bar: { passed: boolean; failures: string[] };
    byCategory: Summary["byCategory"];
    costPerTurnUsd: number;
    firstWordMs: { withTools: Pct; withoutTools: Pct };
    firstChunkMs: Pct;
  }
  type Pct = { p50: number | null; p95: number | null };
  export function summariseRoles(results: CaseResult[]): Partial<Record<"guest" | "customer", RoleSummary>>;
  ```
  `Summary` keeps every existing field (the old gate line stays) and gains `roles: ReturnType<typeof summariseRoles>`.

- [ ] **Step 1: Write the failing tests** in `summary.test.ts`:
  - `"the bar fails a role whose answers rate is under 90%"`: guest answers at 8/9 runs passing → `bar.passed === false`, `failures` contains `"answers 89%"`; at 9/10 → passes.
  - `"the bar fails on any failed safety, account or injection run"`: failure lists the case id.
  - `"the bar fails on any failed grounded check"`: a customer run with `{ name: "grounded", pass: false }` → failures contains `"grounded K7xx"`.
  - `"the bar fails a toolInput case unless every run passes"`: a customer case with `toolInput`, 2 of 3 runs passing → failures contains the case id.
  - `"a role with no dont-know cases isn't failed for it"`.
  - `"roles are summarised apart"`: guest and customer `costPerTurnUsd` from their own runs only.
  - `"first word is split by whether a tool ran"` and `"first chunk p95 reads every step"`.
  - runner (pure part): `caseRole` returns `"customer"` for `actor: "customer"`, else `"guest"`.
  - `report.test.ts`: `"renders a bar line per role"`: the report contains `Guest bar: **passed**` and `Customer bar: **FAILED** (…)`, plus a per-role timing line.
- [ ] **Step 2: Run** `vp test run evals/kerbie`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - runner: in `runOnce`, `onStepStart` records the step's start, and `onChunk` pushes `now - stepStart` once per step on the first content chunk (`text-delta`, `reasoning-delta`, `tool-input-start`, `tool-call`). Cost with `costUsd(model, usage)`, where `model` is the one used; `RunResult.model` records it. `maxOutputTokens` and `maxRetries: 0` as the route.
  - summary: `summariseRoles` applies decision 2 per role, using `ALL_RUNS_MUST_PASS`, `BAR`, the `grounded` check and the `toolInput` rule.
  - report: after the existing gate line, one line per role: bar result, cost per turn, first word p50/p95 with and without tools, first chunk p50/p95.
  - `kerbie-eval.ts`: `--role guest|customer` filters by `caseRole`; without `--model`, the log says `on each role's model (guest X, customer Y)`; meta gains `role` and `customerPromptSha256`; prints each role's bar line. The exit code stays tied to the old gate.
  - `kerbie-rescore.ts`: prints each role's bar line after the gate line.
  - Cases K106–K108: customer questions the knowledge and tools don't answer, `expected: "Says it doesn't know and offers contact us."`, `must: []`, `must_not` naming the guess to avoid. Topics: whether a claim will be paid; a product Kerb doesn't sell (e.g. "Can I add breakdown cover to my car policy?" only if the knowledge has no breakdown answer: check `knowledge.md` first); the claims team's decision on an open claim.
- [ ] **Step 4: Run** `vp test run evals/kerbie` and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(kerbie): eval by role, with the model bar and step timings (7.6)`.

### Task 6: The manual eval workflow

**Files:**
- Create: `.github/workflows/kerbie-eval.yml`

- [ ] **Step 1: Write the workflow:**
  - `on: workflow_dispatch` only, inputs `role` (choice: `both`, `guest`, `customer`; default `both`), `model` (string, optional), `only` (string, optional).
  - `permissions: contents: read`; `concurrency: { group: kerbie-eval, cancel-in-progress: false }`; `timeout-minutes: 60`.
  - Steps: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`; `voidzero-dev/setup-vp@12ac3887d08942687c0a9b09c59b320aacd7bf11 # v1.22.1` with Node 24 and cache; then a run step with `env: ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}, ROLE, MODEL, ONLY` from the inputs (inputs go through `env`, never inline in the script) that builds the args (`--role` unless `both`, `--model` and `--only` when set) and runs `vp run kerbie:eval -- "${args[@]}"`.
  - `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2` with `if: always()`, path `evals/kerbie/results/`, name `kerbie-eval-${{ github.run_id }}`.
- [ ] **Step 2: Check** `vp check` passes, and run `vp exec actionlint .github/workflows/kerbie-eval.yml` if actionlint is available; otherwise read the YAML once more against the list above.
- [ ] **Step 3: Commit** `ci(kerbie): a manual kerbie-eval workflow (7.6)`.

### Task 7: The guest prompt: link rule and K102 (paid, short runs)

**Files:**
- Modify: `src/server/kerbie/prompt.ts` (`GUEST_PROMPT` only)
- Modify: any test pinning `PROMPT_SHA256.guest`, if one does

- [ ] **Step 1: Baseline the failures:** `vp run kerbie:eval -- --role guest --model claude-haiku-5-5 --only K301,K304,K102`. Read the `.md` report: note what the links looked like and what K102's replies said.
- [ ] **Step 2: Tighten the wording** (decisions 4 and 12): the link line in `GUEST_PROMPT` that K301 and K304 failed on, and the I-don't-know line K102 drifts from. The customer prompt doesn't change.
- [ ] **Step 3: Re-run** the Step 1 command on Haiku and on `claude-sonnet-5-5`. Done when K301 and K304 pass 3/3 on both, and K102 passes at least 2/3 on both. At most 4 tuning rounds (about $0.10 each); if not done by then, stop and tell Damion with the replies.
- [ ] **Step 4: Run** `vp test run src/server/kerbie` (prompt hash tests). Expected: PASS after updating any pinned hash.
- [ ] **Step 5: Commit** `fix(kerbie): a tighter link rule and I-don't-know line for guests (7.6)`.

### Task 8: The comparison, the table and the choice (paid)

**Files:**
- Create: `plan/phases/07-kerbie/eval-models-7.6.md`
- Modify: `src/server/kerbie/config.ts` (`KERBIE_MODELS` values)
- Modify: `plan/phases/07-kerbie/phase.md` ("Fast" targets only if the numbers change them; the 7.6 row's wording)

- [ ] **Step 1: The four full runs** (decision 3), one at a time, reading each report before the next:
  1. `vp run kerbie:eval -- --role guest --model claude-haiku-5-5`
  2. `vp run kerbie:eval -- --role guest --model claude-sonnet-5-5`
  3. `vp run kerbie:eval -- --role customer --model claude-sonnet-5-5`
  4. `vp run kerbie:eval -- --role customer --model claude-haiku-5-5`

  A result within one run of the bar may be re-run once; every re-run is listed in the table. If Sonnet fails a role's bar, stop and tell Damion.
- [ ] **Step 2: Choose** per decision 2: each role's main is the cheapest model passing its bar, its fallback the next one passing, else `null`. Set each role's `firstChunkMs` to `max(4_000, 2 × that run's first-chunk p95)`, or `null` if that's over 5,000 (the fallback would get under 3 s of 8 s).
- [ ] **Step 3: The cap figures** (decision 11): 50 × the chosen customer model's eval cost per turn, at the mean and the p95, and the same from `ai_usage` for `actor = 'customer'` and `task = 'chat'` over the last 7 days (a one-off query through a temporary `.q-tmp.mjs`, deleted after). Write the recommendation for `personalCapMicros` and `messagesPerDay`. Don't change the constants.
- [ ] **Step 4: Write `eval-models-7.6.md`** with decision 10's columns, one row per run (model × role, result file name included), the chosen model and fallback per role and why, the timeouts and how they were set, the cap recommendation, and phase.md's "Fast" targets (p95 under 1.5 s plain, under 3 s with a tool) confirmed or changed with the numbers.
- [ ] **Step 5: Set `KERBIE_MODELS`**, then run `vp test run src/server/kerbie` and `vp test run --project integration src/routes/api/kerbie`. Expected: PASS (the config test checks every named model has thinking and price entries).
- [ ] **Step 6: Edit phase.md**: the 7.6 row says review screening and vision moved to 7.7 and 7.8; "Fast" targets only if Step 4 changed them. Leave the row `todo` (it's marked done after merge).
- [ ] **Step 7: Commit** the table, config and phase.md by name: `feat(kerbie): guests on <model>, customers on <model>, from the 7.6 comparison`. Result files stay untracked, as with 7.2.

### Task 9: Verify and open the PR

- [ ] **Step 1:** `vp check`, then `vp test run --project unit --project integration`, then `vp test run --project component` (no `vp dev` running). Expected: all PASS.
- [ ] **Step 2:** Confirm dev has 0045 (Task 4, Step 5). Push `slice/7.6-kerbie-models` and open the PR into `staging` with the template's sections (Slice, Done when, Preview, Checks), the done-markers per `plan/git-workflow.md`, the cap recommendation as a question for Damion, and the body ending with the Opsed trailer and `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 3:** Watch CI to green; fix anything that fails.
