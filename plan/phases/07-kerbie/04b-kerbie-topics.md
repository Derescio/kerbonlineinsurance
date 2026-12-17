# 7.4b Kerbie topic labels

**Status:** done (built 17 Dec 2026). Approved by Damion, 16 Dec 2026. Plan: [04b-kerbie-topics-plan.md](04b-kerbie-topics-plan.md).
**Phase:** 07-kerbie

## Goal

After each Kerbie reply, a cheap model labels the question with one topic from a fixed list. The label is saved with whether Kerbie could answer and whether it sent the person to contact us. No question text is ever stored, and nothing links a label to a person. Phase 9's promotions view reads the labels. Management can then see what people ask Kerbie about, including products Kerb doesn't sell, and aim promotions at real demand.

**Why:** Damion, 16 Dec 2026 (7.4, decision 20). Today `ai_usage` says how often Kerbie didn't know, but not what people were asking about.

## Scope

- **In:**
  - the fixed topic list (decision 1)
  - a `kerbie_topics` table, copied to the lakehouse, with no link to the person
  - a Haiku labelling call after each reply, in the step that already settles the turn
  - its cost in `ai_usage` (task `topic`) and in the spend caps
  - a mock labeller for previews and tests
  - a labelling eval with its own gate
  - the `kerbie:usage` report's topic counts
- **Out:**
  - **The promotions dashboard:** Phase 9 (9.5 or 9.8).
  - **Changing what Kerbie says:** the chat prompt and tools are untouched.
  - **Labelling staff questions:** staff have no launcher.
  - **Back-filling past turns:** there's no question text to label.
  - **Copying `ai_usage` itself:** that's still Phase 9's decision.

## Approaches

Discussed 16 Dec 2026. Damion picked B.

- **A. A topic column on `ai_usage`, and `ai_usage` copied to the lakehouse.** One table, with each label beside its turn's cost. But copying `ai_usage` sends its login id to the lakehouse, which the promotions view doesn't need. It would also settle Phase 9's open export decision as a side effect. Not chosen.
- **B. A small `kerbie_topics` table of its own, copied, with no link to the person. Chosen.** Each row holds only:
  - the day
  - guest or customer
  - the topic
  - whether Kerbie answered, and whether it sent them to contact us
  - the page

  It has no user id and no turn id. `ai_usage` stays operational, and the labelling call is logged there as a `topic` row.
- **Dropped: a nightly batch.** It would mean storing question text until the job ran.

## What exists already

- `src/server/kerbie/chat.ts`: once a turn ends (finish, abort or error), `settle()` builds the `ai_usage` row with `turnUsage()` and runs `settleTurn()` inside `waitUntil`, after the response. `settleTurn` (`src/server/data/ai-spend.ts`) inserts the row and moves the subject's and global `ai_spend` rows in one transaction.
- `src/server/kerbie/signals.ts`: `replySignals(text)` gives `dontKnow` and `handoff`, worked out in code from the reply.
- `src/server/kerbie/config.ts`: `KERBIE_CHAT`, `KERBIE_JUDGE` and `PRICES` (Haiku 5.5 is priced). `aiUsageTasks = ["chat"]` in `values.ts` was built to grow.
- `parsed.page` is the panel's route id, never a URL (7.3).
- The mock model (`mock-model.ts`) runs when `KERBIE_MOCK_MODEL=1` outside production.
- The data contract (`src/server/db/data-contract.ts`) has its tests: copied tables carry `record_delete`, the seed fills every copied table, and every user-id column is treated the same way. `kerbie_topics` has none.
- Housekeeping (`daily` job): `ai_usage` rows go after 13 months, and `ai_spend` rows after 7 days.

## Decisions

### The topics

1. **The fixed list** (Damion, 16 Dec 2026). Keys are stored; labels are for the dashboard and the eval. The list lives in `src/server/kerbie/topics.ts` as a constant, sorted by group then key, and the database check holds the same keys.

   | Group | Key | Label |
   |---|---|---|
   | Kerb's own | `car_cover` | Car cover |
   | | `home_cover` | Home cover |
   | | `excess` | Excess |
   | | `claims` | Claims |
   | | `payments` | Payments and billing |
   | | `renewals` | Renewals |
   | | `policy_changes` | Changing my policy |
   | | `documents` | Documents |
   | | `quotes` | Getting a quote |
   | | `reviews` | Reviews and trust |
   | Not sold yet | `van` | Van |
   | | `motorbike` | Motorbike |
   | | `pet` | Pet |
   | | `travel` | Travel |
   | | `life` | Life |
   | | `landlord` | Landlord |
   | | `business` | Business |
   | Other | `account` | Account and login |
   | | `complaints` | Complaints |
   | | `off_topic` | Off-topic |
   | | `other` | Other |
   | | `unlabelled` | Not labelled (the labeller failed; never offered to the model) |

   Adding a topic later is a code change, a migration for the check constraint, and new eval cases. The old rows keep their keys.

### Labelling

2. **What the labeller reads** (my call): the turn's last user message, plus the assistant reply just before it if there is one, each cut to 500 characters. With that context, a follow-up like "and for my van?" or "yes please" gets the topic it belongs to. The text is held in memory for the call and dropped. It's never logged, and never stored.

3. **The call:**
   - model `claude-haiku-5-5`, in a new `KERBIE_TOPICS` setting in `config.ts` (thinking off, `maxOutputTokens` 20)
   - the AI SDK's structured output, with the topic as an enum of the list minus `unlabelled`, so the model can only answer with a key on the list
   - a short fixed system prompt: what each topic means in one line each, the rule "label what the customer is asking about, not what Kerbie answered", and "Kerb's own products first: a car question is `car_cover` unless it's about one of the more specific Kerb topics"
   - a 5 s limit and no retries
   - if it fails or times out, the row is written as `unlabelled`, so demand counts don't silently drop
   - the prompt is a constant with no per-request data (cost rule 1). It's under Haiku's minimum cacheable length, so it isn't cached, and that's fine at this size.

4. **When it runs:** inside `settle()`'s `waitUntil`, before `settleTurn`, for every turn that reached the model with outcome `ok` or `length`, for guests and customers.
   - Aborted and errored turns get no label: the customer didn't see an answer, and their question may come again.
   - A turn whose last user message has no text gets no label. That can't happen today: the panel sends only text, and confirm taps don't go through the chat route.
   - The customer's response is never held up: the stream has already finished.
   - The labeller's own spend runs inside the turn's settle, not before the model call. The reservation covers it (decision 7).

5. **Mock labeller:** with `KERBIE_MOCK_MODEL=1`, a code-only labeller matches a few keywords (excess, claim, renew, certificate or document, van, pet, travel) and otherwise returns `other`. Previews, E2E and tests make no paid call.

### Storage

6. **`kerbie_topics`** (migration `0044_kerbie_topics.sql`), append-only:

   | Column | |
   |---|---|
   | `id` | bigint identity |
   | `created_at` | timestamptz default now() |
   | `day` | London day, as `ai_usage.day` |
   | `actor` | `guest` \| `customer` (check) |
   | `topic` | one of decision 1's keys (check) |
   | `answered` | boolean: not `dontKnow` (a `length` reply was shown, so it counts) |
   | `handed_off` | boolean: the reply linked contact us (`handoff`) |
   | `page` | the panel's route id, nullable |

   - **Nothing links a row to a person:** no user id, no `ai_usage` id, no session, no IP. Index `(day, topic)`.
   - **Triggers:** `record_delete` (it's copied) and 0002's `refuse_change` on UPDATE, as append-only tables have.
   - **Grants:** INSERT and SELECT only.
   - **Retention:** rows are kept with no purge (my call). They're anonymous, and trends across years are the point. Account closure has nothing to remove, because no row names a person.
   - **Data contract:** `copied: true`, `kind: "append-only"`, `changeColumn: "created_at"`, every column `keep`.
   - **Seed:** about 3,000 rows over the 12 months, spread across topics with a tilt towards the Kerb topics. About 8% are not-sold products, and about 10% have `answered: false`. Synthetic like the rest, so 9.5 has something to model.

7. **One write per turn, still.** `settleTurn(at, usage, topic?)` gains an optional `{ usage: TurnUsage; row: NewKerbieTopic }`. In its one transaction it:
   1. inserts the chat `ai_usage` row
   2. inserts the labeller's `ai_usage` row (`task: "topic"`, model Haiku, its tokens and cost, `steps: 1`, `tools: []`, the same `actor` and `page`, `user_id` as the chat row's)
   3. inserts the `kerbie_topics` row
   4. moves `ai_spend` by both costs

   - `aiUsageTasks` becomes `["chat", "topic"]`, with a migration for the check.
   - **The reservation:** the chat turn reserves `TOPIC_RESERVE_MICROS` (1,000 micros, $0.001) on top of its worst case, so the caps still can't be overshot. Haiku labelling about 400 input tokens and 10 output costs about $0.00005.
   - The personal cap counts the label too (my call). It's under 0.1% of a person's $0.25 daily cap per turn, and keeping one subject per turn keeps the settle simple.
   - **Where the reserve sits** (my call, after the builder check): `TOPIC_RESERVE_MICROS` is part of the chat turn's one reservation.
     - The chat `ai_usage` row carries the whole reservation in `reserved_micros`, and `settleTurn` releases it as today. The topic row's `reserved_micros` is 0.
     - The chat row's no-usage fallback charges the chat part only (the reservation less `TOPIC_RESERVE_MICROS`). An aborted or failed turn, which gets no label, is never billed for one.
   - **A labeller that fails or times out** still gets its `ai_usage` row:
     - `outcome: "error"`, `cost_micros` = `TOPIC_RESERVE_MICROS`, since a timed-out call may still bill tokens. This is the chat row's worst-case rule.
     - The `kerbie_topics` row is written as `unlabelled`, with the turn's real `answered` and `handed_off`.
     - Its log line has the error class only, never the prompt or the provider's message, as `[kerbie] tool failed` does.

### Reporting and checks

8. **`vp run kerbie:usage`** gains a "Topics, last 7 days" table: count per topic, the share Kerbie answered, and the share handed off. Its `topic` row shows the labelling cost. That's how the cost gets measured (cost rule 4).

9. **A labelling eval** (`evals/kerbie/topics/cases.json` and `vp run kerbie:topics-eval`, paid, about $0.003 a run):
   - about 30 questions with their expected topic: 2 per Kerb topic, 1 per not-sold product, 3 off-topic or complaints, and 3 follow-ups that need the earlier reply
   - each question is run once, then exact-match accuracy is checked
   - **gate:** at least 90% overall, and every not-sold product case right on all 3 of its runs. That's the demand the slice exists to count. The not-sold cases run 3 times each; the rest once.
   - it records the cost and p95 time
   - it also runs on Sonnet with `--model`, to confirm Haiku is good enough (cost rule 5)

## Tests

- **Unit:**
  - the topic list's keys are unique; the DB check, the enum and `TOPIC_LABELS` agree
  - the labeller's prompt has no per-request data
  - the context builder cuts each message to 500 characters and uses only the last user message and the reply before it
  - the mock labeller's keywords
  - `answered` and `handed_off` come from the outcome and the signals
- **Integration (real Postgres):**
  - `settleTurn` with a topic writes two `ai_usage` rows (`chat` and `topic`), one `kerbie_topics` row and both costs to `ai_spend`, in one transaction (a failing insert leaves none of them)
  - the `kerbie_topics` row has no user id and refuses UPDATE
  - the route: a finished guest turn and a finished customer turn each write a topic row (mock labeller)
  - an aborted turn writes none
  - a labeller that throws writes `unlabelled`
  - the question text appears nowhere in the database after a turn (searched across `ai_usage`, `kerbie_topics` and `audit_log`)
  - the reservation includes `TOPIC_RESERVE_MICROS`
- **Data contract and seed:** the existing tests cover the new table (record_delete, grants, a seeded copied table).
- **Eval (manual, paid):** the labelling eval passes its gate. The results are recorded in the PR.

## After merge (Damion)

1. Run `0044_kerbie_topics` on dev, then on prod at release.
2. After a week of real traffic, read the `kerbie:usage` topic table and say whether the list needs a topic.

## phase.md and build plan

- Mark the 7.4b row and its box done.
- Phase 9's placeholder line becomes: "From 7.4b: `kerbie_topics` (copied, append-only, no link to the person): topic, answered, handed off, page, day."

## Changed during the build (17 Dec 2026)

- **A label costs about $0.0001, not $0.00005.** The topics eval measured $0.0052 for 49 labels on Haiku, because the prompt with every topic's line is longer than estimated. `TOPIC_RESERVE_MICROS` ($0.001) still covers it about ten times over.
- **The eval: Haiku 49/49 right, p95 1,438 ms; Sonnet 49/49, p95 3,124 ms, 20× the cost.** Haiku stays the labeller (cost rule 5).
- **No fake-timer test of the 5 s limit.** The AI SDK's abort signal (`AbortSignal.timeout`) doesn't run under fake timers, and a real 5 s wait would slow the suite. The limit is the signal's, and a throwing labeller is tested.
- **`kerbie:usage`'s day lines now count `chat` rows only,** with the labelling cost on its own line. Before this, topic rows would have doubled the turn count.

## Left to the builder

- File layout. For example `src/server/kerbie/topics.ts` for the list, prompt and labeller, and `src/server/data/kerbie-topics.ts` for the row type.
- Whether the labeller uses `generateText` with `Output.choice` or `generateObject` with an enum, whichever the installed AI SDK supports.
- The seed's exact distribution, inside decision 6's shape.
- The wording of the labeller's one-line topic descriptions.
