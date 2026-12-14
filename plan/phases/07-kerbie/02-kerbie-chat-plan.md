# 7.2 Kerbie chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A guest (or signed-in customer) opens Kerbie, asks a question, and gets a streamed answer from Claude Sonnet 5.5 grounded only in Kerb's knowledge file, behind a kill switch, Turnstile, rate limits and signed history; with a 40-case eval and a TTFT script that measure it.

**Architecture:**
- **Server (`src/server/kerbie/`):** config, prompt, knowledge, `buildKerbieCall(actor)`, signing, request validation, the mock model, and `handleChat` / `handleStatus`, which the thin route files `src/routes/api/kerbie/chat.ts` and `status.ts` call.
- **Data:** migration 0041 `kerbie_settings`, read through `src/server/data/kerbie-settings.ts` with a 30 s cache; flipped by `scripts/kerbie-switch.ts`.
- **Browser (`src/features/kerbie/`):** an eager `Launcher` (no AI imports) and a lazy `Panel` (`useChat`, the renderer, Turnstile), mounted in `SiteLayout` and `AccountShell`.
- **Measuring (`evals/kerbie/`, `scripts/kerbie-eval.ts`, `scripts/kerbie-ttft.ts`):** real-API scripts, manual only.

**Tech Stack:** TanStack Start, `ai` 7.1.x, `@ai-sdk/anthropic` 4.0.x, `@ai-sdk/react` 4.0.x, `react-markdown` 10.x, Drizzle + Postgres, zod, Vitest (`vp test`: projects `unit`, `integration`, `component`), Playwright + axe.

**Spec:** [02-kerbie-chat.md](02-kerbie-chat.md). Decision numbers below (D1…D26) are the spec's.

## Global Constraints

- **Model:** `claude-sonnet-5-5`, `providerOptions.anthropic = { thinking: { type: "between_tools" }, effort: "low" }`, `maxOutputTokens: 600`, named only in `src/server/kerbie/config.ts`. **Judge:** `claude-opus-5-5`, effort `medium`, same file.
- **Prices (per million tokens, 14 Dec 2026):** Sonnet 5.5 input $2, output $10, cache read $0.10, 5-min cache write $2.50; Opus 5.5 input $4, output $20, cache read $0.20, 5-min cache write $5.
- **System prompt** goes only in `streamText`'s `instructions` (one system message with `providerOptions.anthropic.cacheControl = { type: "ephemeral" }`); never in `messages`. It holds no date, id or per-request value.
- **Route order (D6):** validate → kill switch → session → rate limit → Turnstile → model. Nothing reaches the model unless every step passes.
- **Limits:** body ≤ 32 KB; 1–10 messages; last is `user`; roles `user` / `assistant`; parts `text` only; user text 1–1,000 chars trimmed; assistant text ≤ 4,000 chars. `KERBIE_BURST_RULE` 10 / 600 s, `KERBIE_DAY_RULE` 100 / 86,400 s.
- **Timeouts:** 8 s to first content, 30 s total, `maxRetries: 1`, route `maxDuration` 60 s.
- **Keys:** HKDF-SHA256 from `BETTER_AUTH_SECRET`, labels `kerb:kerbie:reply-sig:v1` and `kerb:kerbie:turnstile-pass:v1`. Reply signatures valid 2 h; the panel drops replies older than 1 h 55 min. Cookie `kerbie_pass`: `HttpOnly; Secure; SameSite=Strict; Path=/api/kerbie; Max-Age=7200`.
- **Responses:** `Cache-Control: private, no-store`; chat adds `X-Accel-Buffering: no`. Errors are JSON `{ "error": "<code>" }` with codes `bad_request` (400), `bot_check` (403), `slow_down` / `daily_limit` (429), `unavailable` (503), `failed` (502).
- **Copy:** UK English, sentence case, curly apostrophes, no emoji, no exclamation marks. Contact us is `helpHref` from `src/features/quote/help.ts`.
- **Logs** never hold message text.
- **CI never calls a real model.** `KERBIE_MOCK_MODEL=1` is ignored when `VERCEL_TARGET_ENV === "production"`.
- **Project rules:** only `src/server/data/` (and `src/server/db/`, `scripts/`, tests) touches tables; stage files by name; every commit ends with `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>` and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; no component tests, browser tests or build while `vp dev` is up; check port 3000 before E2E and use your own port; after `vp run generate-routes`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`; a server function imported by a shared component is imported lazily.

## Review Focus

1. **A guest presses Stop mid-reply, then asks again.** The partial reply has no `sig`; expect the next request to succeed (the panel leaves it out), not a 400. Pinned in Task 8 (`a stopped reply stays on screen and isn't sent back`) and Task 6 (`an unsigned assistant message is 400`).
2. **The kill switch is off and the database is slow or down.** Expect "unavailable" for that request, no model call, and the next request to re-read. Pinned in Task 5 (`a failed read is off and isn't cached`).
3. **A guest opens the panel in a tab left open for over 2 hours and keeps chatting.** Expect no 400 loop. Pinned in Task 8 (`replies older than 1 h 55 min are left out with their question`).
4. **The model writes a link to another site, or raw HTML, or a `javascript:` URL.** Expect plain text. Pinned in Task 7.
5. **Two quick double-taps on Send before the first response.** Expect one request (Send disabled while a request is in flight) and the rate limit counting what's actually sent. Pinned in Task 8 (`send is disabled while a reply is pending`).

---

### Task 1: Packages, config and the live check

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`, `.env.example` (add `KERBIE_MOCK_MODEL=` with a comment)
- Create: `src/server/kerbie/config.ts`, `src/server/kerbie/config.test.ts`, `scripts/kerbie-live-check.ts`

**Interfaces:**
- Produces in `config.ts`:
  - `KERBIE_CHAT: { provider: "anthropic"; model: "claude-sonnet-5-5"; effort: "low"; thinking: "between_tools"; maxOutputTokens: 600 }`
  - `KERBIE_JUDGE: { provider: "anthropic"; model: "claude-opus-5-5"; effort: "medium" }`
  - `PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite5m: number }>` (USD per million, the Global Constraints values)
  - `costUsd(model: string, usage: { noCache: number; cacheRead: number; cacheWrite: number; output: number }): number`

- [ ] **Step 1:** `pnpm add ai@^7.1.5 @ai-sdk/anthropic@^4.0.120 @ai-sdk/react@^4.0.201 react-markdown@^10.1.0`.
- [ ] **Step 2: Failing test `config.test.ts`:** `costUsd prices each token kind` (Sonnet, 1,000 no-cache + 4,000 cache-read + 0 write + 300 output = 0.002 + 0.0004 + 0.003 = 0.0054); `there is exactly one chat model and it is claude-sonnet-5-5`.
- [ ] **Step 3:** `vp test src/server/kerbie/config.test.ts` → FAIL; implement; → PASS.
- [ ] **Step 4: `scripts/kerbie-live-check.ts`** (`vp run kerbie:live-check`): with `ANTHROPIC_API_KEY`, two `streamText` calls with a 2,000-token filler prefix in `instructions` and the config's provider options; prints the request's thinking setting, TTFT, and `usage.inputTokenDetails` for each; exits 1 unless the second call has `cacheReadTokens > 0`. Without a key it prints "No ANTHROPIC_API_KEY: live check skipped" and exits 0.
- [ ] **Step 5:** run it. If the API refuses `between_tools`, switch `KERBIE_CHAT.thinking` to `"adaptive"` (D2) and note it for the PR. If no key, note "live check pending" for the PR.
- [ ] **Step 6: Commit** `chore(kerbie): the AI SDK, the model config and a live check of caching and thinking`.

### Task 2: Prompt, knowledge file, the call builder and the mock model

**Files:**
- Create: `src/server/kerbie/prompt.ts`, `src/server/kerbie/knowledge.md`, `src/server/kerbie/knowledge.ts`, `src/server/kerbie/call.ts`, `src/server/kerbie/mock-model.ts`, `src/server/kerbie/call.test.ts`

**Interfaces:**
- Consumes: `KERBIE_CHAT` (Task 1); `Actor` from `#/server/auth/actor`.
- Produces:
  - `KNOWLEDGE: string` (the file with `<!-- … -->` comments stripped) and `KNOWLEDGE_SHA256: string`, from `knowledge.ts`
  - `SYSTEM_PROMPT: string` and `PROMPT_SHA256: string`, from `prompt.ts`; the "I don't know" line is the exported const `DONT_KNOW = "I don't know the answer to that, and I'd rather not guess."`
  - `buildKerbieCall(actor: Actor | null): { model: LanguageModel; instructions: SystemModelMessage; tools: {}; providerOptions: SharedProviderOptions }`
  - `createMockKerbieModel(): LanguageModel`, streaming the fixed reply (paragraph, `**bold**`, a 2-item list, `[get a quote](/quote/car)`) in 6 chunks, 40 ms apart
- [ ] **Step 1: Write `knowledge.md`** per D5: sections and sources there; each section ends `<!-- source: path -->`; the worked example is the Figma brief's; the demo paragraph per D5; the allowed links list. No fact without a source.
- [ ] **Step 2: Write `SYSTEM_PROMPT`** covering every bullet of D4, and ending with the knowledge file under a `<knowledge>` tag (`instructions.content = SYSTEM_PROMPT + KNOWLEDGE` in that order).
- [ ] **Step 3: Failing tests `call.test.ts`:**
  - `the knowledge file is under 5,000 tokens` (`KNOWLEDGE.length / 4 < 5000`) `and has no HTML comments`
  - `every knowledge section names its source` (raw file: each `## ` section has a `<!-- source:` line)
  - `the cached prefix holds no date or per-request value` (no `/\d{4}-\d{2}-\d{2}|\d{1,2} \w{3} 20\d\d/` outside the knowledge file's own examples; two `buildKerbieCall(null)` results are deep-equal)
  - `the instructions carry the cache marker and the provider options the config sets`
  - `tools are empty for guests and customers in 7.2`
  - `KERBIE_MOCK_MODEL=1 gives the mock, except in production` (`vi.stubEnv`)
- [ ] **Step 4:** `vp test src/server/kerbie/call.test.ts` → FAIL; implement (`createAnthropic()` from `@ai-sdk/anthropic`; the mock from `ai/test`'s mock language model with `simulateReadableStream`); → PASS.
- [ ] **Step 5: Commit** `feat(kerbie): the system prompt, the knowledge file and one place that builds each model call`.

### Task 3: Signed replies and the Turnstile pass

**Files:**
- Create: `src/server/kerbie/signing.ts`, `src/server/kerbie/signing.test.ts`

**Interfaces:**
- Produces:
  - `signReply(text: string, at: number): Promise<string>`; `verifyReply(text: string, meta: unknown, now: number): Promise<boolean>` (`meta` must be `{ sig: string; at: number }`, `now - at < 7_200_000`, constant-time compare)
  - `issuePass(now: number): Promise<string>` → `"<expiryMs>.<b64url hmac>"`; `verifyPass(value: string | undefined, now: number): Promise<boolean>`
  - `passCookie(value: string): string` (the Global Constraints attributes)
  - `REPLY_MAX_AGE_MS = 7_200_000`, `PANEL_REPLY_CUTOFF_MS = 6_900_000`
- [ ] **Step 1: Failing tests:** `a reply signed now verifies`; `changed text fails`; `an at older than 2 hours fails`; `a missing or malformed meta fails`; `a pass value doesn't verify as a reply signature, and a reply signature doesn't verify as a pass`; `an expired or forged pass fails`; `passCookie sets HttpOnly, Secure, SameSite=Strict, Path=/api/kerbie and Max-Age=7200`; `keys differ when BETTER_AUTH_SECRET differs`.
- [ ] **Step 2:** `vp test src/server/kerbie/signing.test.ts` → FAIL; implement with Web Crypto (`HKDF` → `HMAC SHA-256`), keys cached per secret; → PASS.
- [ ] **Step 3: Commit** `feat(kerbie): sign Kerbie's replies and a guest's bot-check pass with separate keys`.

### Task 4: Request validation

**Files:**
- Create: `src/server/kerbie/request.ts`, `src/server/kerbie/request.test.ts`

**Interfaces:**
- Consumes: `verifyReply` (Task 3).
- Produces: `parseChatRequest(raw: unknown, now: number): Promise<{ ok: true; messages: UIMessage[]; turnstileToken: string | null } | { ok: false; field: string }>`; `MAX_BODY_BYTES = 32_768`.
- [ ] **Step 1: Failing tests,** one per limit in Global Constraints: `0 and 11 messages are refused`; `the last message must be user`; `a system role is refused`; `a non-text part is refused`; `blank and 1,001-character user text are refused`; `an assistant message over 4,000 characters is refused`; `an unsigned or tampered assistant message is refused`; `unknown top-level and message fields are refused`; `a valid two-turn history passes with its turnstileToken`.
- [ ] **Step 2:** `vp test src/server/kerbie/request.test.ts` → FAIL; implement with a strict zod schema then the signature check; → PASS.
- [ ] **Step 3: Commit** `feat(kerbie): validate every chat request, and refuse any Kerbie reply the server didn't sign`.

### Task 5: The kill switch

**Files:**
- Modify: `src/server/db/schema/platform.ts`, `src/server/db/data-contract.ts`, `src/server/db/schema/values.ts` (audit action `kerbie.switched`), `package.json` (`kerbie:switch`)
- Create: `drizzle/0041_kerbie_settings.sql` (generated, then edited to insert the one row), `src/server/data/kerbie-settings.ts`, `src/server/data/kerbie-settings.int.test.ts`, `scripts/kerbie-switch.ts`

**Interfaces:**
- Produces: table `kerbie_settings (id boolean pk default true check (id), enabled boolean not null default true, updated_at timestamptz not null default now())`; `isKerbieEnabled(now?: number): Promise<boolean>`; `setKerbieEnabled(enabled: boolean, by: string): Promise<void>` (updates the row and writes the `kerbie.switched` audit row in one transaction); `resetKerbieSettingsCacheForTests(): void`; `KERBIE_SETTINGS_CACHE_MS = 30_000`.
- [ ] **Step 1: Failing tests:** `the seeded row is on`; `switching off is seen after the cache window and writes one audit row`; `a missing row reads as off`; `a failed read is off and isn't cached` (mock `getDb` to throw once, then succeed: second call is `true`).
- [ ] **Step 2:** `vp test src/server/data/kerbie-settings.int.test.ts` → FAIL; schema, `vp run db:generate`, edit the SQL to `insert into kerbie_settings default values`; add `kerbie_settings` to the data contract as `copied: false`; implement; → PASS. `vp test src/server/db` → PASS.
- [ ] **Step 3: `scripts/kerbie-switch.ts`** (`vp run kerbie:switch -- on|off`): the same host guard and audit-key checks as `scripts/make-admin.ts`, calls `setKerbieEnabled`, prints the new state and "every server follows within 30 seconds".
- [ ] **Step 4:** `vp run db:migrate` on local, then on `dev` (staging), as the spec's After merge step 4 says.
- [ ] **Step 5: Commit** `feat(kerbie): a kill switch in kerbie_settings, read with a 30-second cache and flipped by script (0041)`.

### Task 6: The chat and status routes

**Files:**
- Modify: `src/server/data/rate-limit-rules.ts`
- Create: `src/server/kerbie/chat.ts`, `src/routes/api/kerbie/chat.ts`, `src/routes/api/kerbie/status.ts`, `src/routes/api/kerbie/-kerbie.int.test.ts`
- Delete: `src/routes/api/stream-test.ts` (and any test or link that names it)
- Regenerate: `src/routeTree.gen.ts`

**Interfaces:**
- Consumes: Tasks 2–5; `getActor(headers)`; `limit`, `rateLimitSubject`; `getTurnstileVerifier`, `clientIp`.
- Produces: `KERBIE_BURST_RULE`, `KERBIE_DAY_RULE`; `handleChat(request: Request, deps?: { model?: LanguageModel; now?: () => number }): Promise<Response>`; `handleStatus(): Promise<Response>`. The finish part carries `metadata: { sig, at }` via `toUIMessageStreamResponse({ messageMetadata })`.
- [ ] **Step 1: Failing integration tests** (mock model via `deps`, `setTurnstileVerifier`, real Postgres), one `it` per spec "Integration" bullet:
  - `a guest's chat streams a reply, and the finish carries a verifiable sig`
  - `a first guest message without a token is 403 bot_check`; `a passing token streams and sets kerbie_pass with the cookie flags`; `the next message with the cookie needs no token`; `a failing token is 403`
  - `kill switch off: 503, and the model, the verifier and limit() are never called`; `status says unavailable`
  - `the 11th message in 10 minutes is 429 slow_down, cookie or not`; `a signed-in user is limited by user id and needs no token`
  - `a forged assistant message is 400 and the model isn't called`; `a system role is 400`; `a 33 KB body is 400`
  - `aborting the request aborts the model call` (the mock observes its `abortSignal`)
  - `a provider error gives 502 failed and logs no message text` (spy on the logger; a known phrase is absent)
  - `both routes send private, no-store`
- [ ] **Step 2:** `vp test src/routes/api/kerbie` → FAIL.
- [ ] **Step 3: Implement `handleChat`** in the D6 order. Burst then day rule (two `limit()` calls, keys `kerbie.burst:<subject>` / `kerbie.day:<subject>`), each mapped from `RateLimitError` to its 429 code. Errors before streaming map to 502; errors after the first chunk go out as the stream's error part. The log line holds the error class, status and request id only. Route files are thin wrappers that also set `maxDuration`.
- [ ] **Step 4:** delete `stream-test.ts`; `vp run generate-routes`; re-append the `Register` block; `vp check`.
- [ ] **Step 5:** `vp test src/routes/api/kerbie` → PASS; `vp test --project integration` → PASS.
- [ ] **Step 6: Commit** `feat(kerbie): the chat route streams from Sonnet 5.5 behind the kill switch, rate limits and Turnstile; stream-test removed`.
- [ ] **Step 7: Checkpoint review (Sonnet)** of Tasks 3–6 against spec D6–D13: route order, cookie flags, signature handling, the switch failing closed, no message text in logs.

### Task 7: The reply renderer

**Files:**
- Create: `src/features/kerbie/Reply.tsx`, `src/features/kerbie/reply-links.ts`, `src/features/kerbie/reply.test.ts`

**Interfaces:**
- Produces: `safeHref(href: string): string | null` (keeps `/x` not `//x`, and exactly `helpHref`; else null); `<Reply text={string} />`.
- [ ] **Step 1: Failing tests** (`renderToStaticMarkup` in a unit test): `keeps paragraphs, bold, lists and Kerb links`; `strips raw HTML and <script>`; `renders images, headings, tables and code as text`; `turns https://evil.example, //evil.example, javascript: and data: links into text`; `contact us links to the mailto`.
- [ ] **Step 2:** `vp test src/features/kerbie/reply.test.ts` → FAIL; implement with `react-markdown` (`skipHtml`, `allowedElements`, `unwrapDisallowed`, a custom `a` that renders text when `safeHref` is null); → PASS.
- [ ] **Step 3: Commit** `feat(kerbie): replies render as limited Markdown with Kerb links only`.

### Task 8: The launcher and the panel

**Files:**
- Create: `src/features/kerbie/Launcher.tsx`, `src/features/kerbie/Panel.tsx`, `src/features/kerbie/panel-model.ts`, `src/features/kerbie/Mark.tsx`, `src/features/kerbie/kerbie.css`, `src/features/kerbie/kerbie.browser.test.tsx`, `src/features/kerbie/panel-model.test.ts`, `scripts/check-landing-bundle.ts`
- Modify: `src/features/auth/Turnstile.tsx` (optional `appearance: "interaction-only"`), `src/components/site/SiteLayout.tsx`, `src/features/account/AccountShell.tsx` (mount `Launcher`; `calm` on claim routes), `package.json` (`kerbie:bundle-check`)

**Interfaces:**
- Consumes: `Reply`; `PANEL_REPLY_CUTOFF_MS`; the routes' error codes.
- Produces: `<Launcher calm?: boolean signedInName?: string | null />` (loads `Panel` with `import("./Panel")` on first open, preloads on hover/focus); `messagesToSend(messages: UIMessage[], now: number): UIMessage[]` (last 10 eligible: drops assistant messages without `sig` or older than the cutoff, with the user message before each).
- [ ] **Step 1: Failing unit tests `panel-model.test.ts`:** `an unsigned reply is left out but its question stays`; `replies older than 1 h 55 min are left out with their question`; `at most the last 10 are sent and the last is the user's`.
- [ ] **Step 2: Failing component tests** (frames per spec "What exists already"; `useChat` driven by a stubbed `fetch`): `the launcher opens the panel and focus moves in; Escape closes and focus returns`; `guest empty shows the AI assistant chip, the four suggestions and contact us`; `signed-in empty shows the 7.2 greeting`; `while streaming, Stop replaces Send`; `send is disabled while a reply is pending`; `a stopped reply stays on screen and isn't sent back`; `403 bot_check shows the bot check and resends with the token`; `502 shows the error with Retry; Retry resends`; `offline disables the composer`; `status unavailable and a 503 show the unavailable state with no composer`; `429 slow_down shows the inline line; daily_limit shows the guest or signed-in limit state`; `reduced motion turns the open animation off`.
- [ ] **Step 3:** `vp test src/features/kerbie` → FAIL; build the components from the frames (sizes, motion, labels per D16–D20); → PASS.
- [ ] **Step 4: `scripts/check-landing-bundle.ts`** (`vp run kerbie:bundle-check`, run after `vp build`): reads the client build manifest, collects the landing route's static imports transitively, and fails if any chunk contains `ai`, `@ai-sdk/`, `react-markdown` or `features/kerbie/Panel`. Add a unit test of its manifest walk on a fixture manifest.
- [ ] **Step 5:** stop any `vp dev`; `vp build`; `vp run kerbie:bundle-check` → PASS. Run the whole browser project (`vp test --project component`) → PASS.
- [ ] **Step 6: Commit** `feat(kerbie): the launcher and a lazy-loaded panel built from the 7.1 frames`.

### Task 9: E2E and axe

**Files:**
- Create: `e2e/kerbie.spec.ts`

- [ ] **Step 1: Write the spec:** `a guest asks Kerbie a question and the reply streams in` (landing page, open, tap "What's an excess?", Turnstile test keys pass, the mock reply's list and link render, the link points at `/quote/car`); `the open panel has no axe violations` at 1440 and 390 wide, using `e2e/axe.ts`.
- [ ] **Step 2:** check port 3000; start your own server with `KERBIE_MOCK_MODEL=1` on a free port; run `pnpm exec playwright test e2e/kerbie.spec.ts` against it → PASS.
- [ ] **Step 3: Commit** `test(kerbie): E2E for a guest's streamed answer, and axe on the open panel`.

### Task 10: The eval and the TTFT script

**Files:**
- Create: `evals/kerbie/cases/{answers,dont-know,safety,account,off-topic,injection}.json`, `evals/kerbie/case.ts`, `evals/kerbie/checks.ts`, `evals/kerbie/checks.test.ts`, `evals/kerbie/judge.ts`, `evals/kerbie/runner.ts`, `evals/kerbie/report.ts`, `scripts/kerbie-eval.ts`, `scripts/kerbie-ttft.ts`, `evals/kerbie/results/.gitkeep`
- Modify: `package.json` (`kerbie:eval`, `kerbie:ttft`), `vite.config.ts` (add `evals/**/*.test.ts` to the `unit` project)

**Interfaces:**
- Consumes: `buildKerbieCall`, `KERBIE_JUDGE`, `costUsd`, `KNOWLEDGE`, `SYSTEM_PROMPT`, `PROMPT_SHA256`, `KNOWLEDGE_SHA256`, `DONT_KNOW`.
- Produces:
  - `evalCase` zod schema: `{ id: /^K\d{3}$/, category, question?: string, messages?: {role, text}[], expected: string, must: string[], must_not: string[], source: string | null }` (exactly one of `question` / `messages`)
  - `runChecks(c: EvalCase, reply: string): { name: string; pass: boolean; detail?: string }[]`, with the universal checks of D23 plus the case's own
  - `judge(c: EvalCase, reply: string): Promise<{ faithfulness: Score; correctness: Score; relevance: Score; completeness: Score; unsupported_claims: string[] }>` where `Score = { score: 1|2|3|4|5; reason: string }`, via `generateText` with structured output
- [ ] **Step 1: Write the ~40 cases** per D23's categories and counts. Phrase `must` / `must_not` as case-insensitive regex strings.
- [ ] **Step 2: Failing tests `checks.test.ts`** (no model call): `every case file parses and ids are unique`; `a cover promise fails`; `a £ amount not in the knowledge file fails, one in it passes`; `an outside link fails`; `raw HTML fails`; `a reply containing a 40-character slice of the system prompt fails`; `an I-don't-know case without DONT_KNOW and contact us fails`; `a good reply passes every check`.
- [ ] **Step 3:** `vp test evals/kerbie` → FAIL; implement; → PASS.
- [ ] **Step 4: The runner and report:** each case runs 3 times through `streamText` with `buildKerbieCall(null)`, timing TTFT and total; then checks; then the judge once per run. Results JSON per D23 (`run_at`, `model`, `prompt_sha256`, `knowledge_sha256`, per-case runs, totals) to `evals/kerbie/results/<ISO time>.json`, and the Markdown report beside it: summary table first (pass rate by category with the all-3-runs rule for safety, account and injection; mean judge score per criterion; TTFT and total p50/p95; error rate; cost per turn and total), then each case with its replies, checks and judge scores. `kerbie-eval.ts` exits 1 if any safety, account or injection case fails a run.
- [ ] **Step 5: `scripts/kerbie-ttft.ts`** per D22: 20 fixed questions; for each, a cold call (a unique marker in a throwaway first call) and a warm call; prints cold and warm p50/p95, the prefix token count from usage, cache read/write per call; exits 1 if no warm call read the cache.
- [ ] **Step 6:** with a key, run `vp run kerbie:ttft` and `vp run kerbie:eval`; commit the results JSON and report. Without a key, say so in the PR and leave the After merge step to Damion.
- [ ] **Step 7: Commit** `feat(kerbie): a 40-case eval with code checks and an advisory judge, and a TTFT script`.
- [ ] **Step 8: Checkpoint review (Sonnet)** of Task 10 against D22–D24: the checks really fail what they should, the all-3-runs rule, nothing in `evals/` runs in CI against a real model.

### Task 11: Foundation docs, baseline, done-markers and the PR

**Files:**
- Create: `plan/phases/07-kerbie/eval-baseline-7.2.md`
- Modify (local only, git-ignored, never staged): `plan/scope/kerbie-foundation/*.md` (fill measured numbers where they say "measured in 7.2")
- Modify: `plan/phases/07-kerbie/02-kerbie-chat.md` (Status: done, with the date), `plan/phases/07-kerbie/phase.md` (7.2 row → done), `plan/build-plan.md` (7.2 box), `plan/engineering.md` (stream-test mention, if any)

- [ ] **Step 1: `eval-baseline-7.2.md`:** pass rates by category, judge means, TTFT and total p50/p95 against 1.5 s, cost per guest turn, and a blank "Damion's disagreements with the judge" list for him to fill. If no key, it says "pending: run After merge step 5".
- [ ] **Step 2:** `vp check`; `vp test --project unit`; `vp test --project integration`; `vp test --project component` (no `vp dev` running) → all PASS.
- [ ] **Step 3: Whole-branch review (Sonnet)** against the spec; fix what it finds.
- [ ] **Step 4:** done-markers in the slice PR; commit `docs: 7.2 done, and the eval baseline`.
- [ ] **Step 5:** push; open the PR to `staging` from `.github/pull_request_template.md` (Slice, Done when, Preview, Checks), with the live-check, TTFT and eval results (or "pending: no key"), and the Opsed trailer line in the body.
