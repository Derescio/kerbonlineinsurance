# 7.4b Kerbie topic labels: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After each finished Kerbie reply, Haiku labels the question with one topic from a fixed list. That label is saved with whether Kerbie answered and whether it handed off, in an anonymous, copied `kerbie_topics` row. The labelling call is logged as an `ai_usage` row with task `topic`, and the turn's one settle transaction writes everything.

**Architecture:** `topics.ts` holds the list, the prompt, the context builder, and a real and a mock labeller. In `chat.ts`, `settle()` runs the labeller inside its `waitUntil`, then calls `settleTurn(at, usage, topic)`. That writes the chat row, the topic usage row and the `kerbie_topics` row, and moves `ai_spend`, all in one transaction. The chat reservation grows by `TOPIC_RESERVE_MICROS`.

**Tech stack:** Vercel AI SDK 7 (`generateText` with `Output.choice`), Drizzle and Postgres (migration `0044`), Vitest.

**Spec:** [04b-kerbie-topics.md](04b-kerbie-topics.md). Decisions are cited as "D<n>".

## Global constraints

- **Branch and commits:**
  - Branch `slice/7.4b-kerbie-topics` from `origin/staging`.
  - Stage files by name and never `git add` a folder.
  - Every commit ends with both trailers:
    `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
    `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- **Privacy:** no question or reply text is ever stored or logged. A log line names the error class only.
- **The labeller's prompt** is a constant with no per-request data.
- **Database:** never run `db:migrate` against dev; Damion runs `0044`. Integration tests use the Docker Postgres.
- **Paid runs:** `vp run kerbie:topics-eval` is approved by Damion, at about $0.003 a run.
- **Environment:** start `vp dev` from PowerShell. Use Python with `newline=""` for file rewrites, and the Edit tool otherwise.

## Review focus

1. **The usage report.** Topic rows in `ai_usage` must not count as turns: `usageReport` filters `task = 'chat'` (Task 4).
2. **An aborted or errored turn** gets no label and no topic charge (Task 3).
3. **A labeller that hangs** can't hold the settle past 5 s, and the turn still settles (Task 3).
4. **A refused second write.** A failing `kerbie_topics` insert rolls back the chat row too, so the caps never drift (Task 2).
5. **Question text never lands in the database** (Task 3 integration).

---

### Task 1: Branch, topics module, table and migration

**Files:**
- Create: `src/server/kerbie/topics.ts`, `src/server/kerbie/topics.test.ts`
- Modify: `src/server/db/schema/values.ts`, `src/server/db/schema/platform.ts`, `src/server/db/data-contract.ts`, `src/server/db/app-role.int.test.ts`
- Create: `drizzle/0044_kerbie_topics.sql` (generated, with triggers appended by hand)

**Interfaces:**
- Produces:
  - In `values.ts`:
    - `kerbieTopics`: D1's 22 keys, in table order, as `const`
    - `type KerbieTopic`
    - `aiUsageTasks = ["chat", "topic"]`
  - In `topics.ts`:
    - `TOPIC_LABELS: Record<KerbieTopic, string>`
    - `LABELLED_TOPICS`: every key except `unlabelled`
    - `TOPICS_PROMPT: string`: one line per labelled topic, plus D3's two rules
    - `topicContext(messages: { role: "user" | "assistant"; text: string }[]): string | null`: the last user text and the assistant text just before it, each cut to 500 characters, as `"Kerbie said: …\n\nCustomer asked: …"`. It returns `null` when the last user text is empty.
    - `mockTopic(context: string): KerbieTopic`: D5's keywords, else `other`
  - In `platform.ts`, the table `kerbieTopics` with:
    - columns `id` (bigint identity), `createdAt`, `day` (`londonDay()`), `actor`, `topic`, `answered`, `handedOff`, `page`
    - checks for actor (`guest` or `customer`) and topic
    - index `kerbie_topics_day_topic_idx (day, topic)`
  - Migration `0044`:
    - the table and the `ai_usage_task_check` change
    - appended: `refuse_change` BEFORE UPDATE (as `policy_versions_append_only`) and `record_delete('id')`
    - appended: `REVOKE UPDATE, DELETE ON kerbie_topics FROM kerb_app`
  - Data contract: `kerbie_topics`, `copied: true`, `kind: "append-only"`, `changeColumn: "created_at"`, every column `keep`.
  - App-role test: `kerbie_topics: ["INSERT", "SELECT"]`.

- [ ] **Step 1:** `git switch -c slice/7.4b-kerbie-topics origin/staging`. Commit the spec and plan: `docs(kerbie): 7.4b spec and plan, topic labels`.
- [ ] **Step 2:** Write `topics.test.ts`:
  - the keys are unique and equal `kerbieTopics`
  - `TOPIC_LABELS` covers every key
  - `LABELLED_TOPICS` lacks `unlabelled`
  - `TOPICS_PROMPT` names every labelled key and has no digits (no dates or amounts)
  - `topicContext` cuts each part to 500 characters, uses only the last user message and the reply before it, and gives `null` for empty text
  - `mockTopic("what's my excess")` is `excess`, `mockTopic("do you do pet insurance")` is `pet`, and `mockTopic("hello")` is `other`
- [ ] **Step 3:** Run `vp test src/server/kerbie/topics.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement `topics.ts`, the schema and the contract.
- [ ] **Step 5:** Run `vp exec drizzle-kit generate --name kerbie_topics`, append the triggers and the revoke, then `vp exec drizzle-kit check`. Expected: one `0044_kerbie_topics.sql`, and "Everything's fine".
- [ ] **Step 6:** Run `vp test src/server/kerbie/topics.test.ts src/server/db`. Expected: PASS. The seed's copied-table test fails until Task 5; that's expected here.
- [ ] **Step 7:** Commit `feat(kerbie): the topic list and the anonymous kerbie_topics table`.

### Task 2: `settleTurn` writes the label in the same transaction

**Files:**
- Modify: `src/server/data/ai-spend.ts`, `src/server/data/ai-spend.int.test.ts`

**Interfaces:**
- Consumes: Task 1's table and `KerbieTopic`.
- Produces:
  - `TurnUsage` gains `task?: "chat" | "topic"` (default `chat`)
  - `interface TopicWrite { usage: TurnUsage; row: { actor: "guest" | "customer"; topic: KerbieTopic; answered: boolean; handedOff: boolean; page: string | null } }`
  - `settleTurn(at, usage, topic?: TopicWrite, db?)`:
    1. inserts the chat row
    2. if `topic` is given, inserts its usage row (`task: "topic"`, `reservedMicros: 0`) and the `kerbie_topics` row (`day: at.day`)
    3. moves `ai_spend` by `usage.costMicros + (topic?.usage.costMicros ?? 0)`, and releases `usage.reservedMicros`

  The argument order is unchanged, so existing callers still work.

- [ ] **Step 1:** Write the tests:
  - With a topic: two `ai_usage` rows (`chat`, `topic`), one `kerbie_topics` row with no user column, and the spend moved by both costs.
  - Without a topic: as today.
  - A topic whose row breaks the check (`topic: "nope" as never`) throws, and leaves no `ai_usage` row and an unchanged `ai_spend`.
  - An UPDATE on `kerbie_topics`, run as the app role, fails.
- [ ] **Step 2:** Run `vp test src/server/data/ai-spend.int.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kerbie): the turn's settle writes its topic label and labelling cost`.

### Task 3: The labeller, wired into the chat route

**Files:**
- Modify: `src/server/kerbie/config.ts`, `src/server/kerbie/topics.ts`, `src/server/kerbie/usage.ts`, `src/server/kerbie/chat.ts`
- Test: `src/server/kerbie/topics.test.ts`, `src/server/kerbie/usage.test.ts`, `src/routes/api/kerbie/-kerbie.int.test.ts`

**Interfaces:**
- Produces:
  - In `config.ts`:
    - `KERBIE_TOPICS = { model: "claude-haiku-5-5", thinking: "disabled", maxOutputTokens: 20, timeoutMs: 5_000 }`
    - `TOPIC_RESERVE_MICROS = 1_000`
  - `labelTopic(context: string, deps?: { model?: LanguageModel; signal?: AbortSignal }): Promise<{ topic: KerbieTopic; usage: LanguageModelUsage | null; failed: boolean }>`. It uses `generateText({ model, system: TOPICS_PROMPT, prompt: context, output: Output.choice({ options: LABELLED_TOPICS }), maxOutputTokens, providerOptions: { anthropic: { thinking: { type: "disabled" } } } })` with a 5 s `AbortSignal.timeout`, and no retries (`maxRetries: 0`). On failure it returns `{ topic: "unlabelled", usage: null, failed: true }` and logs `[kerbie] topic failed` with the error class only. With `KERBIE_MOCK_MODEL=1` (not production) it returns `mockTopic(context)` with zero usage.
  - `topicUsage(result, context: TurnContext): TurnUsage`, in `usage.ts`:
    - `task: "topic"`, model Haiku, `steps: 1`, `tools: []`, `ttftMs: null`, `reservedMicros: 0`
    - `costMicros` from `costUsd`, or `TOPIC_RESERVE_MICROS` when `failed`
    - `outcome: failed ? "error" : "ok"`
    - `dontKnow` and `handoff` false
  - `turnUsage`'s no-usage fallback charges `reservedMicros - TOPIC_RESERVE_MICROS` (never below 0). The chat route reserves `worstCaseMicros(...) + TOPIC_RESERVE_MICROS`.
  - In `chat.ts`'s `settle(end)`: when the outcome is `ok` or `length` and `topicContext(parsed.messages)` isn't null, the deferred work is `labelTopic(...)`, then `settleTurn(at, usage, { usage: topicUsage(...), row: { actor, topic, answered: !usage.dontKnow, handedOff: usage.handoff, page } })`. Otherwise it calls `settleTurn(at, usage)` as today. `actor` is `"customer"` for any signed-in actor, else `"guest"`.

- [ ] **Step 1:** Write the unit tests:
  - `labelTopic` with a mock language model that returns `"travel"` gives `travel`
  - one that throws gives `unlabelled` and `failed`, and its log has no prompt text
  - one that hangs gives `unlabelled` after 5 s (fake timers)
  - `topicUsage` charges the reserve on failure
  - `turnUsage`'s fallback excludes the topic reserve
- [ ] **Step 2:** Write the route integration tests (mock chat model, a stubbed labeller via deps):
  - a finished guest turn writes one `kerbie_topics` row with `actor: "guest"` and the topic
  - a customer's turn writes `actor: "customer"`
  - an aborted turn writes none
  - a labeller failure writes `unlabelled` plus a topic `ai_usage` row with `outcome: "error"`
  - the reservation equals the worst case plus `TOPIC_RESERVE_MICROS`
  - after a turn whose question is "UNIQUE-QUESTION-7d1f", no text column in `ai_usage`, `kerbie_topics` or `audit_log` contains it
- [ ] **Step 3:** Run `vp test src/server/kerbie src/routes/api/kerbie`. Expected: FAIL.
- [ ] **Step 4:** Implement. `ChatDeps` gains `labelTopic?` for the tests.
- [ ] **Step 5:** Run the same command. Expected: PASS.
- [ ] **Step 6:** Commit `feat(kerbie): label each finished question with Haiku after the reply`.

### Task 4: The usage report counts turns only, and shows topics

**Files:**
- Modify: `src/server/data/ai-usage-report.ts`, `scripts/kerbie-usage.ts`
- Test: the report's existing test file (`src/server/data/ai-usage-report.int.test.ts`, or wherever `usageReport` is tested)

**Interfaces:**
- Produces:
  - `usageReport`'s two queries add `task = 'chat'`, so the report's cost total doesn't count the labelling.
  - A `labellingMicros` total per day, from `task = 'topic'`.
  - `topicReport(days: number, db?): Promise<{ topic: KerbieTopic; questions: number; answeredRate: number; handedOffRate: number }[]>`, sorted by count, most first.
  - The script prints "Topics, last 7 days" as a table with the labels from `TOPIC_LABELS`, and the labelling cost.

- [ ] **Step 1:** Test:
  - topic rows don't change `turns` or `costMicros`
  - `labellingMicros` sums them
  - `topicReport` counts and rates per topic over the window
- [ ] **Step 2:** Run the test. Expected: FAIL. Then implement and run again. Expected: PASS.
- [ ] **Step 3:** Commit `feat(kerbie): kerbie:usage counts turns only and lists the week's topics`.

### Task 5: Seed

**Files:**
- Modify: `scripts/seed/types.ts` (`SeedPlan.kerbieTopics`), `scripts/seed/builders.ts`, `scripts/seed/write.ts` (`["kerbieTopics", schema.kerbieTopics]` in `TABLES`)

**Interfaces:**
- About 3,000 rows over the seed's 12 months, from the seed's rng (`rng.fork("kerbie-topics")`):
  - Kerb topics weighted, the heaviest being `car_cover`, `claims`, `excess` and `payments`
  - not-sold topics about 8% in all, `travel` and `van` most
  - `off_topic`, `other` and `complaints` about 6%
  - `unlabelled` about 0.5%
  - `answered` false about 10% of the time, mostly on not-sold topics and `other`
  - `handedOff` about 7%, and mostly when not answered
  - `actor` about 70% guest
  - `page` from the seed's existing route ids

- [ ] **Step 1:** Run `vp test scripts/seed`. Expected: the copied-table test FAILs on `kerbie_topics`.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Run `vp test scripts/seed`. Expected: PASS, including "does nothing on a second run".
- [ ] **Step 4:** Commit `test(seed): a year of synthetic topic labels`.

### Task 6: The labelling eval

**Files:**
- Create: `evals/kerbie/topics/cases.json` (about 30 cases: `{ id: "T001"…, messages: [{role, text}], expected: KerbieTopic, runs?: 3 }`), `evals/kerbie/topics/run.ts`, `evals/kerbie/topics/run.test.ts`
- Create: `scripts/kerbie-topics-eval.ts`
- Modify: `package.json` (`"kerbie:topics-eval": "node scripts/kerbie-topics-eval.ts"`)

**Interfaces:**
- `topicCase`, a zod schema, and `scoreTopics(results): { accuracy: number; notSoldAllRight: boolean; gate: boolean }`. The gate is accuracy ≥ 0.9 and `notSoldAllRight`.
- The script:
  - runs each case's `topicContext` through `labelTopic` with `--model` (default `KERBIE_TOPICS.model`), 3 times for the not-sold cases and once for the rest
  - prints each miss, the accuracy, the gate, p95 time and the cost
  - writes `evals/kerbie/results/topics-<iso>.md`

- [ ] **Step 1:** Unit tests: `cases.json` parses, the ids are unique, every not-sold key has a case, and every case has `runs: 3` where its topic is not sold. `scoreTopics` passes and fails as the gate says.
- [ ] **Step 2:** Run the tests. Expected: FAIL. Then implement and run again. Expected: PASS.
- [ ] **Step 3:** Run `vp run kerbie:topics-eval` (paid, approved). Expected: the gate passes. If not, adjust `TOPICS_PROMPT`'s lines (not the cases), and rerun.
- [ ] **Step 4:** Run `vp run kerbie:topics-eval -- --model claude-sonnet-5-5` once, for the comparison (cost rule 5). Record both runs in the PR.
- [ ] **Step 5:** Commit `test(kerbie): a labelling eval with its own gate`, with the results files.

### Task 7: Docs, full check, PR

- [ ] **Step 1:** Update:
  - the spec's Status
  - phase.md's 7.4b row
  - build-plan's 7.4b box
  - the Phase 9 placeholder line (from the spec)
- [ ] **Step 2:** Run `vp check --fix`, the full `vp test` in the background, then `vp build` (not `vp run build`, which runs `db:deploy`). Expected: all pass.
- [ ] **Step 3:** One final whole-branch review with a `sonnet` reviewer. Fix what's real.
- [ ] **Step 4:** Push and open the PR against `staging`, using the template. Include the migration note for Damion, the eval results and the after-merge steps.
