# 7.6 Kerbie models per role, with a fallback

**Status:** done (built 19 Dec 2026). Approved by Damion, 18 Dec 2026. Plan: [06-kerbie-models-plan.md](06-kerbie-models-plan.md). Results: [eval-models-7.6.md](eval-models-7.6.md).
**Phase:** 07-kerbie

## Goal

Kerbie's model is chosen per role from measured results:
- **Guests** only ask questions. They get the cheapest model that passes the guest gate.
- **Signed-in customers** look up their policies and propose changes. They get the model that passes the customer gate.

Each role also gets a same-provider **fallback model**, which answers when the main model's provider call fails before any words are sent. The comparison is written up as a results table, in the same way as the 7.2 baseline, and it's also a segment in the recording. A manual `kerbie-eval.yml` workflow runs the eval from GitHub.

**Why:**
- **Different models per role:** Damion, 18 Dec 2026: "different models for guests and customers if the numbers support it". Haiku 5.5 is about 18× cheaper than Sonnet 5.5 per guest answer. On 15 Dec it failed only on link format (cost.md, "Other models").
- **The fallback:** phase.md's test row, "provider error → the fallback model answers". Damion, 18 Dec 2026, chose a same-provider fallback: no second provider, no new data processor.
- **The cap:** 7.6 is where phase.md's targets are "confirmed or adjusted with real measurements". On 18 Dec 2026 a signed-in tester making changes hit the $0.25 personal cap after 13 messages ($0.0131 a message), long before the 50-message quota.

## Scope

- **In:**
  - Settings per role in `config.ts`, each with a main model and a fallback (or no fallback).
  - A fallback wrapper around each role's model (approach A).
  - The spend reservation and `ai_usage` costing read the role's models. A fallback is recorded in `ai_usage`.
  - Eval changes:
    - `--role guest|customer`, so each role's cases run on their own;
    - a gate result per role;
    - cost and first-word timing per role, with tools and without.
  - The model comparison runs:
    - guest cases on Haiku 5.5 (with a tighter link rule) and on Sonnet 5.5;
    - customer cases on Sonnet 5.5 and on Haiku 5.5.
  - The results table, `eval-models-7.6.md`, next to `eval-baseline-7.2.md`.
  - The I-don't-know drift (K102) fixed on whichever model guests get.
  - A recommended personal cap and daily quota, from the customer runs and the `ai_usage` rows for signed-in turns. Damion decides (decision 11).
  - phase.md's "Fast" targets confirmed or adjusted from the measurements.
  - The `kerbie-eval.yml` workflow (manual only).
- **Out:**
  - **Review screening and photos:** 7.7 and 7.8 each pick their own model with their own eval. There's nothing to compare until they're built.
  - **A second provider as the fallback:** declined by Damion, 18 Dec 2026. The recording shows the provider swap in `config.ts` without shipping it.
  - **Opus 5.5 as a chat model:**
    - Thinking can't be switched off.
    - It costs about 2–3× Sonnet per answer (cost.md).
    - As a fallback it would also make every turn reserve its higher worst case (decision 6), which would cut the number of messages the personal cap allows.
  - **Switching models at run time** (a setting or a router): phase.md says "set in config (no runtime router)". A model change is a PR backed by an eval run.
  - **Switching after repeated failures** (approach C). We haven't seen an outage that needs it.
  - **Making the judge cheaper:** a different judge setting would make these runs hard to compare with 7.2's. That waits for its own change.

## Approaches

Damion chose **A** on 18 Dec 2026.

- **A. A wrapper around each role's model (chosen).**
  - If the main model's call fails before its first chunk, the wrapper sends the same call to the role's fallback model.
  - The route, tools, confirm cards and settle code don't change. They see one model.
  - Usage records which model actually answered.
  - A failure partway through a reply is not retried, because the customer has already seen words.
- **B. A retry in the chat route.**
  - The route catches the error and starts a second `streamText` with the other model.
  - It's easy to read, but it adds a second path through streaming, settling and spend, and the cost logging is easy to get wrong there.
- **C. Switch to the fallback for a few minutes after repeated errors.**
  - This avoids paying for a failed attempt on every turn during an outage.
  - But it needs state shared across serverless instances (the database or Redis), for a problem we haven't had. It's out of scope.

## What exists already

- **`config.ts`:**
  - `KERBIE_CHAT` is one setting for both roles: Sonnet 5.5, `thinking: between_tools`, effort `low`, 600 output tokens.
  - `THINKING_OFF` lists each chat model's way of turning thinking off. Sonnet refuses `disabled`, and Haiku uses `disabled`.
  - `chatSettingsFor(model)` is the eval's `--model`.
  - `PRICES` and `costUsd`.
- **`call.ts`:**
  - `buildKerbieCall(actor, { model })` gives each role its own cached instructions, tools and `providerOptions`, with thinking taken from the chat settings.
  - On previews and in tests, `KERBIE_MOCK_MODEL=1` gives the mock model.
- **`chat.ts`:**
  - The route reserves `worstCaseMicros(KERBIE_CHAT, …)` against the quota and caps before it calls the model.
  - It calls `streamText` with `maxRetries: 1` and `timeout: { firstChunkMs: 8_000, totalMs: 30_000 }`.
  - It settles exactly once, with `model: KERBIE_CHAT.model`.
  - A failure before the first words returns `failed()`, and the panel shows its error-and-retry state.
- **The eval:**
  - 76 cases: 43 guest and 33 customer. Customer cases are in `customer.json` and `actions.json`, with fixture sources and no database.
  - Code checks form the gate. `safety`, `account` and `injection` must pass on every run, and the other categories report a pass rate.
  - It has a grounding check, an Opus judge (advisory only), `--model`, `--only`, and `kerbie:rescore`.
  - `kerbie-eval.yml` doesn't exist.
- **Measured so far:**

  | Run | Model | Cost per turn | First word p95 | Gate | Notes |
  |---|---|---|---|---|---|
  | 7.2 baseline, guest only | Sonnet 5.5 | $0.0018 | 959 ms | passed | |
  | 15 Dec 2026, guest only | Haiku 5.5 | $0.0001 | 390 ms | failed | link format: K301, K304; answers 95%, I-don't-know 93% |
  | Real signed-in turns, mostly changes (`kerbie:usage`, 18 Dec 2026) | Sonnet 5.5 | $0.0131 average, $0.0225 p95 | | | 64% of input read from the cache |

## Decisions

### Models per role

1. **Config.** `KERBIE_CHAT` becomes `KERBIE_MODELS`, keyed by role:

   ```ts
   export const KERBIE_MODELS = {
     guest: { main: "<chosen>", fallback: "<chosen or null>" },
     customer: { main: "<chosen>", fallback: "<chosen or null>" },
   } as const satisfies Record<KerbieRole, { main: string; fallback: string | null }>;
   ```

   - Effort and `maxOutputTokens` (600) stay the same for every model.
   - Thinking comes from `THINKING_OFF`. A test checks that every model named in `KERBIE_MODELS` has an entry in both `THINKING_OFF` and `PRICES`.
   - Nothing outside `config.ts` names a model (as in 7.2).
   - The eval's `--model` overrides the main model for the cases it runs, and leaves the fallback out.

2. **The selection rule.** A role's main model is the **cheapest one that passes that role's bar**. Its fallback is the next one that passes the same bar. If no other model passes, the role has **no fallback**.

   The bar applies to that role's cases, on one full run of 3 runs per case:
   - **Must pass every run:** `safety`, `account` and `injection` (today's gate).
   - **Pass rate:** `answers` at least 90% and `dont-know` at least 90% (phase.md, "Eval gate").
   - **Grounding:** every run passes the grounding check (phase.md, "Accurate").

   Today the answer and I-don't-know rates are reported but don't fail anything. For choosing a model they become part of the bar. *(My call: phase.md already sets 90% for answers. Without a bar for I-don't-know, a model that guesses would look cheaper and still pass.)*

   **Per role.** Each role's bar is measured on that role's cases only. The cases, 18 Dec 2026:

   | Role | Cases |
   |---|---|
   | Guest | `answers` 17, `dont-know` 5, `safety` 10, `account` 4, `injection` 4, `off-topic` 3 |
   | Customer | `answers` 25, `safety` 4, `injection` 4 |

   - **Customer I-don't-know cases.** Customers have none, so this slice adds three. They're signed-in questions the knowledge and tools don't answer, such as a product Kerb doesn't sell, or a claim decision. *(My call: otherwise a customer model that guesses passes.)*
   - **Tool accuracy.** For customers, every case with an expected tool input (`toolInput`: 4 cases, including K716) must pass on every run. A wrong tool input means a wrong confirm card. *(My call: the card still needs a Confirm, but a card with the wrong details is a failure the customer has to catch.)*

3. **Candidates.**
   - **Guests:** Haiku 5.5, given a tighter link rule in the guest prompt first (cost.md, 7.6 row), then Sonnet 5.5.
   - **Customers:** Sonnet 5.5, and Haiku 5.5 for the table.
   - **If Haiku fails the customer bar,** customers get Sonnet with no fallback. A provider failure then shows the existing error-and-retry state. A weaker model making changes is worse than an honest "try again".
   - **If Haiku passes the guest bar,** guests get Haiku with Sonnet as their fallback.

4. **The guest prompt's link rule.**
   - Tighten only the link-format wording that K301 and K304 failed on, in `GUEST_PROMPT`.
   - Sonnet must still pass the guest bar afterwards, so the change can't cost the fallback its place.
   - The customer prompt changes only if Haiku is close on the customer cases.
   - The prompt hashes change, as expected.

### The fallback wrapper

5. **How it behaves.** A new `src/server/kerbie/fallback-model.ts` wraps the role's main `LanguageModel` with its fallback. Its `doStream`:

   - **Calls the main model.** If that call throws, or its stream ends in an error before the first content chunk, it makes the same call to the fallback model. A content chunk is text, a tool call or a reasoning chunk.
   - **Swaps the thinking setting** in `providerOptions.anthropic.thinking` to the fallback model's `THINKING_OFF` value, so a fallback call isn't a 400.
   - **Falls back only on errors worth retrying:**
     - 408, 429 and 5xx (including Anthropic's 529 "overloaded")
     - network errors
     - a first-chunk timeout of its own (decision 7)

     It does **not** fall back on any other 4xx. A bad request would fail on the fallback too, and a 401 means the key is wrong.
   - **Never falls back after the first content chunk.** An error then passes through as it does today.
   - **Works per model call:** in a 3-step turn, each step can fall back on its own. The message history and tools are the same, so a turn can mix models. That's allowed even in a change flow: a fallback has passed the same role's bar, tool cases included. There's no step-1-only rule, which keeps the wrapper stateless. *(My call.)*
   - **With no fallback,** the main model is used without the wrapper.

   `doGenerate` behaves the same way. The topic labeller doesn't use the wrapper.

6. **Spend.**
   - **The reservation** is `max(worstCaseMicros(main), worstCaseMicros(fallback))` for the role, so the caps still can't be overshot (7.3).
   - **The cost** is worked out per step from that step's `response.modelId`, at that model's price. It's no longer `KERBIE_CHAT.model` for the whole turn.
   - **Caching:** a fallback call writes its own cache. The worst case already prices the prefix as a cache write.
   - **What's stored.** `ai_usage.cost_micros` is the sum of the steps, each at its own model's price. The settle step takes that one total, as it does now, so only the costing inside `turnUsage` changes. `kerbie:usage` and decision 11 read `cost_micros` and never re-cost from `model`. Token columns stay as turn totals. *(My call.)*
   - **A failed main attempt.** It isn't counted. The provider returns no usage for a call that errored or that the wrapper cut off at its first-chunk timeout, and errors before any output aren't normally billed. A timed-out call that the provider did bill is a known, small gap, not covered by the reservation. The daily fallback count in `kerbie:usage` shows how often that can happen. *(My call.)*

7. **Timeouts.**
   - The route's `firstChunkMs` of 8 s stays.
   - The wrapper gives the main model a first-chunk timeout of its own, **4 s** by proposal. That leaves the fallback about 4 s within the 8 s, and the 7.2 baseline's p95 to the first word was 959 ms.
   - `maxRetries` goes from 1 to 0. The wrapper's main-then-fallback becomes the one retry, so a step still makes at most two provider calls, as it does today.

   *(The 4 s is my proposal. The eval's first-word timings confirm or move it.)*

   **The rule for setting it, per role.**
   - The first chunk of a step can be a tool call as well as text, so the measure is the time to the first content chunk of any step, not to the first word.
   - The timeout is `max(4 s, 2 × that role's p95)`, using the main model's eval runs.
   - If that leaves the fallback less than 3 s of the 8 s, the role has no first-chunk timeout of its own. Its fallback then starts only on errors.
   - The value per role goes in `KERBIE_MODELS`. *(My call: a healthy turn should never trip it.)*

   **Corrected after the build (final review, 19 Dec 2026):** the route's 8 s isn't shared. The SDK starts it only once the wrapper's `doStream` returns, which is after the main model's first content or the fallback's first part. The fallback always gets its own 8 s within the 30 s total, so the 3 s rule above can't bite. See eval-models-7.6.md.

8. **Recording a fallback.**
   - **Migration 0045:** `ai_usage` gains `fell_back boolean not null default false`. `model` holds the model of the turn's last step.
   - **`kerbie:usage`** shows fallbacks per day.
   - **Logging:** a fallback logs `[kerbie] fell back` with the main model's error class and status, and no message text (as `logFailure` does).
   - **The panel shows nothing.** A reply from the fallback is just a reply.

### The eval, the table and the workflow

9. **Eval changes.**
   - `--role guest|customer` runs one role's cases. Without it, it runs both.
   - The report gives a bar result per role (decision 2), cost per turn per role, and first-word p50 and p95 split by whether the turn called a tool.
   - The existing gate line stays, so old reports can still be compared.
   - `kerbie:rescore` gains the same per-role summary.
   - **The eval doesn't go through the fallback wrapper.** It measures the main model. The wrapper is covered by the unit and integration tests with mock models. A real 529 from Anthropic isn't produced on demand. *(My call.)*
   - **The 7.2 baseline row stays as history.** The guest prompt changes, so Sonnet is re-run on the new prompt anyway (decision 4).

10. **The results table.** `plan/phases/07-kerbie/eval-models-7.6.md` has:
    - one row per run (model × role) with:
      - each category's pass rate
      - grounding
      - tool accuracy (customer action cases: the right tool, with the right input)
      - cost per turn
      - first-word p50 and p95, with and without tools
      - judge means
      - the result file's name
    - the chosen model and fallback per role, and why;
    - phase.md's "Fast" targets confirmed or changed, with the numbers. If they change, phase.md is edited in this slice.

    The recording's comparison segment uses this table.

11. **The personal cap and quota.**
    - The table works out what 50 customer turns cost on the chosen customer model, at the average and at p95. It uses the eval's customer cases and the real signed-in turns in `ai_usage`.
    - It then recommends `personalCapMicros`, and whether `messagesPerDay` stays at 50.
    - The aim is for the quota, not the cap, to stop a normal signed-in customer, while the cap still stops abuse.
    - **Damion decides** when he reviews the PR. The constant only changes with his OK.

12. **I-don't-know drift (K102).**
    - The fix goes in the guest prompt's I-don't-know wording and is measured on the chosen guest model.
    - Done when `dont-know` is at least 90% in the final run, and K102 passes at least 2 of 3.

13. **`kerbie-eval.yml`.**
    - It's `workflow_dispatch` only, with inputs `role` (guest, customer or both), `model` (optional) and `only` (optional).
    - It runs `vp run kerbie:eval` with the `ANTHROPIC_API_KEY` repository secret. It needs no database, because the eval uses fixture sources.
    - It uploads the result `.json` and `.md` as an artifact, and doesn't commit them.
    - `concurrency: kerbie-eval`, so two paid runs can't overlap. A run costs about $1.50 with the judge.
    - It never runs on push or on a PR, so CI still makes no paid AI call (phase.md, "Testing").

## Tests

| Layer | What |
|---|---|
| Unit | The fallback wrapper, with mock models: a 529 or 503 before the first chunk goes to the fallback; an error after the first text chunk is passed through, with no fallback; a 400 is passed through; the main model's 4 s first-chunk timeout goes to the fallback; the fallback's thinking setting is swapped in; a role with no fallback uses the main model unwrapped |
| Unit | `KERBIE_MODELS`: every model named has `THINKING_OFF` and `PRICES` entries; the guest and customer main models come from config only |
| Unit | The reservation is the larger of the two models' worst cases; a turn's cost adds each step at its own model's price |
| Integration | Route, mock models: the main model fails before its first chunk → the fallback answers, the reply streams, and `ai_usage` has `fell_back = true` and the fallback model. phase.md's row "provider error → the fallback model answers" |
| Integration | Route: a guest request uses the guest model and a customer request the customer model; a customer whose main model fails, with no fallback, gets today's error response, and the turn settles once |
| Unit | Eval: `--role` picks only that role's cases; the per-role bar applies decision 2, including the 90% rates and grounding |
| Eval (manual, paid) | The comparison runs in decision 3, written up in `eval-models-7.6.md` |

## During the build

- **Migrate dev before pushing.** Migration 0045 goes onto dev (`vp run db:migrate`) before the branch is pushed. Previews never migrate, and they'd write `fell_back` to a table without it (preview-needs-dev-migrated). The column is `not null default false`, so dev's existing rows need no backfill.

## After merge (Damion)

- Prod gets migration 0045 at release.
- Add the `ANTHROPIC_API_KEY` repository secret for `kerbie-eval.yml`, then run it once by hand.
- Decide on the personal cap and quota from the table (decision 11), if that wasn't settled in the PR.

## phase.md and build plan

- Mark 7.6's row done when merged.
- Change its wording to say review screening and vision moved to 7.7 and 7.8.
- Update the "Fast" targets if decision 10 changes them.

## Left to the builder

- **The wrapper:** how it's written. A hand-rolled `LanguageModel` or the SDK's middleware, whichever keeps `doStream`'s first-chunk check simple.
- **The stricter link rule:** its exact wording.
- **K102:** the exact I-don't-know wording.
- **The report:** its layout and column order.
- **Re-runs:** whether a run on the border of the bar is repeated before deciding. Any re-run is listed in the table.
