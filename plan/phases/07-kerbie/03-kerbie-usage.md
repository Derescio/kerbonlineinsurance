# 7.3 Kerbie usage: logging, the daily quota and the spend cap

**Status:** done (built 15 Dec 2026). Approved by Damion, 15 Dec 2026. Plan: [03-kerbie-usage-plan.md](03-kerbie-usage-plan.md).
**Phase:** 07-kerbie

## Goal

Every Kerbie turn is measured and paid for within a budget. Each turn writes one `ai_usage` row (tokens, model, latency, cost, and a few code-only signals about how the turn went), never message text. Before each model call the route reserves the turn's worst-case cost against the person's daily spend cap and Kerb's global daily cap, in one atomic step, so concurrent requests can't overshoot; after the stream it settles to the real cost.

**Why:** Damion (15 Dec 2026): cost has to be measured per turn and bounded before auto-reload goes back on and before more people use Kerbie. Conversations are **not** stored: the quota and the cap need counts, not text, and the browser already sends at most the last 10 messages, so there is nothing to summarise. What the business learns from chats comes from code-only signals now (option 1 of the 15 Dec discussion); labelled transcripts with a 30-day retention are a possible later slice, near Phase 9, once the privacy notice covers them.

## Scope

- **In:** migration 0042 (`ai_usage`, `ai_spend`, `kerbie_settings.daily_cap_micros`); the `kerbie:cap` script; the reservation and settlement functions; the worst-case cost estimate; per-subject and global daily spend caps; the message-count quota replacing `KERBIE_DAY_RULE`; the code-only signals (page, handoff, don't-know, steps, outcome); the panel sending its page's route id; account-closure and housekeeping changes; a `kerbie:usage` report script; phase.md updated to drop thread storage and summaries.
- **Out:** storing messages or threads, thread summaries, a past-conversations list (dropped, 15 Dec 2026); topic or sentiment labels and any transcript retention (a later slice, if wanted); an admin usage screen; tools (7.4), whose step count this slice only makes room for; Redis (8.3's decision); exporting `ai_usage` to ADF (Phase 9).

## Approaches

Discussed 15 Dec 2026.

1. **Store threads and messages, summarise long threads in the background** (phase.md as first written). Cross-device history and transcripts for disputes, at the cost of personal-data retention, deletion on closure, a summary model call per long thread and a bigger privacy notice. **Not chosen:** Damion isn't convinced stored conversations earn their keep; the 10-message window already bounds history.
2. **Usage, quota and cap only, with code-only signals.** No text stored. Cheap, nothing new to retain. Loses transcripts for "Kerbie told me I was covered" disputes; 7.4's no-promises rule and 7.5's `kerbie_actions` audit cover what Kerbie *does*. **Chosen.**
3. **Option 2 plus 30-day text and nightly topic labels.** Answers "what do people ask?" but brings back retention. **Deferred:** a separate slice if Damion wants topic reporting.

## What exists already

- `src/server/kerbie/chat.ts`: validate → kill switch → session → rate limit (`KERBIE_BURST_RULE` 10 per 10 min, `KERBIE_DAY_RULE` 100 a day, per user or hashed IP) → Turnstile → `streamText` → `firstWordsOrError` → SSE. Errors `daily_limit` (429) and `unavailable` (503) already have panel states from 7.1/7.2.
- `src/server/kerbie/config.ts`: `KERBIE_CHAT` (Sonnet 5.5, `maxOutputTokens` 600), `PRICES`, `costUsd(model, { noCache, cacheRead, cacheWrite, output })`.
- `src/server/db/rate-limit.ts`: `limit()` and `rateLimitSubject()` (`user:<id>` or `ip:<keyed hash>`).
- `src/server/kerbie/prompt.ts`: `DONT_KNOW`, the exact sentence Kerbie uses when the knowledge doesn't cover a question. The knowledge file's only contact route is `mailto:hello@kerb.opsedsolutions.com`.
- `closeAccountRows` (`src/server/data/account.ts`) and `deleteExpiredRows` (`src/server/data/job-rows.ts`), which this slice extends.
- `waitUntil` from `@vercel/functions`, already used by auth and imports.

## Decisions

### What a turn records

1. **`ai_usage`, one row per turn** (migration 0042):

   | Column | Type | Notes |
   |---|---|---|
   | `id` | bigint identity | |
   | `created_at` | timestamptz | `now()` |
   | `day` | date | the London calendar day, `(now() at time zone 'Europe/London')::date`, matching `ai_spend.day` |
   | `user_id` | text, FK `users.id` `on delete set null`, nullable | null for guests |
   | `actor` | text: `guest` \| `customer` \| `staff` | from the session's actor |
   | `task` | text: `chat` | 7.7 adds `review_check`; the eval never writes rows |
   | `model` | text | the model id actually called |
   | `input_tokens` | integer | uncached input |
   | `cache_read_tokens` | integer | |
   | `cache_write_tokens` | integer | |
   | `output_tokens` | integer | |
   | `steps` | smallint | model calls in the turn (1 until 7.4) |
   | `tools` | text[] | tool names that ran, sorted, empty until 7.4 |
   | `ttft_ms` | integer, nullable | null if no word arrived |
   | `latency_ms` | integer | request start to stream end |
   | `cost_micros` | bigint | US dollars × 1,000,000, from `costUsd`; integers so sums are exact |
   | `reserved_micros` | bigint | what the reservation held |
   | `outcome` | text: `ok` \| `length` \| `aborted` \| `error` | `length` = hit `maxOutputTokens`; `aborted` = Stop or a closed tab |
   | `page` | text, nullable | the panel's route id (decision 3) |
   | `dont_know` | boolean | decision 4 |
   | `handoff` | boolean | decision 4 |

   Indexes: `(user_id, day)` and `(day)`. Check constraints on the enums and on non-negative counts. No message text, no IP or IP hash, no email: a unit test feeds a turn with a known phrase and asserts it appears in no column and no log line.

2. **Only turns that reached the model write a row.** A refusal before the model (bad request, kill switch, rate limit, bot check, cap) writes nothing: it cost nothing, and the rate-limit table already counts it.
3. **Page:** the panel adds `page` to the request: the deepest matched TanStack route id (e.g. `/account/policies/$policyId`), never the URL, so no ids or query strings reach the row. The server accepts it only if it's in the app's route-id list (generated from `routeTree.gen.ts` at build time; anything else is stored as null, not refused). Optional, so an old panel tab still works.
4. **Don't-know and handoff**, from the finished reply text, in code (no model): `dont_know` is true when the reply contains `DONT_KNOW`; `handoff` is true when it links the contact email. Computed in the stream transform that already sees the text, then the text is dropped.

### The quota and the caps

5. **Three daily limits.** The message quota and the personal cap live in `KERBIE_LIMITS` in `src/server/kerbie/config.ts`; the global cap is a runtime setting (decision 5a). Starting numbers are mine and Damion can change them; 7.6 and 8.3 may tune them:

   | Limit | Applies to | Starting value | When exceeded |
   |---|---|---|---|
   | Message quota | each user, or each hashed guest IP | 50 messages a London day | `429 daily_limit` |
   | Personal spend cap | the same subject | $0.25 a day (~140 turns at today's $0.0018) | `429 daily_limit` |
   | Global spend cap | all of Kerbie | $5.00 a day (~2,800 turns) | `503 unavailable` (the "contact us" state) |

   The quota replaces `KERBIE_DAY_RULE` (removed); `KERBIE_BURST_RULE` stays. The quota counts on the subject's `ai_spend.turns`, incremented **at reservation** in the same conditional upsert as the cap check (`turns < quota` joins its `where`), so it's exact under concurrency and resets at London midnight. "50 messages" means 50 that reached the model: refused attempts don't count (the burst rule already counts every attempt). My call: `limit()` bins on UTC and counts refusals, which would make the quota 50 *attempts*. Guests behind one IP share both limits, as they share the burst rule today.

   **One global cap for guests and customers alike** (Damion, 15 Dec 2026, option A): no guest sub-cap or reserved customer share. Heavy guest traffic can close Kerbie for everyone until midnight; that's accepted, because management raises the cap as traffic and funds allow (decision 5a), and the usage report shows who is spending it.

   **5a. The global cap is a runtime setting**, not config: a `daily_cap_micros` bigint column on `kerbie_settings` (migration 0042, default 5,000,000 = $5.00, check > 0), read with the kill switch's 30-second cache. `vp run kerbie:cap -- <dollars>` sets it and writes a `kerbie.cap_changed` audit row with the old and new values, like `kerbie:switch`; with no argument it prints the current cap and today's spend. A raise takes effect within 30 seconds, including reopening a day that had hit the cap. Prefixing `--env prod` follows the other scripts' convention.
6. **`ai_spend`, the reservation ledger** (migration 0042): `scope` text (`global`, or the subject string from `rateLimitSubject`), `day` date (London), `reserved_micros` bigint, `spent_micros` bigint, `turns` integer, primary key `(scope, day)`, checks that all three are ≥ 0. The hashed guest IP lives here as it already does in `rate_limits`, never in `ai_usage`.
7. **Reserve, atomically, before the model**, straight after Turnstile, so a bot that fails the check reserves nothing. One transaction, the subject row then the global row, each an upsert that adds the reservation only if `reserved + spent + amount <= cap`:
   ```sql
   insert into ai_spend (scope, day, reserved_micros) values ($scope, $day, $amount)
   on conflict (scope, day) do update set reserved_micros = ai_spend.reserved_micros + $amount
     where ai_spend.reserved_micros + ai_spend.spent_micros + $amount <= $cap
   returning scope
   ```
   No row back from either → roll back the transaction (so the subject row isn't left holding money) and refuse per decision 5. The fresh-insert case must also respect the cap (an amount above the cap on an empty day is refused). The row lock on the conflicting row serialises concurrent requests, so two requests at the cap get one success and one refusal. The day comes from the database clock. Fails closed: a database error is the existing `502 failed`.
8. **The worst-case amount**, `worstCaseMicros(settings, steps, inputBytes)` in `src/server/kerbie/cost.ts` (pure, unit tested), for each of `steps` model calls: the cached prefix at the cache-**write** price (an upper bound on whether it's warm), plus `inputBytes` (the UTF-8 size of the validated messages, a safe ceiling on their tokens) at the uncached input price, plus `maxOutputTokens` at the output price. The prefix's token count is a constant measured by the TTFT script with a margin (e.g. 3,500 for today's ~2,800) and a unit test that fails if the knowledge-size test's estimate exceeds it. `steps` is 1 now; 7.4 passes its step cap (3). On Sonnet 5.5 a typical 1-step reservation is about $0.017, roughly 10× a real turn, which is why the cap is settled, not just counted.
9. **Settle after the stream**, in `waitUntil`, in **one transaction**: insert the `ai_usage` row; on the subject and global rows, `reserved -= reserved_micros`, `spent += cost_micros` (`turns` was already counted at reservation). That transaction is the turn's one usage write. Cost comes from the provider's reported usage (input, cache read, cache write, output) through `costUsd`, rounded up to the micro-dollar.
   - **Aborted or errored after the first word:** settle with whatever usage the SDK reports; if it reports none, `cost_micros = reserved_micros` (charge the worst case; fails safe), outcome `aborted` or `error`.
   - **Failed before the first word** (the 502 path): settle the same way, usually with zero output tokens.
   - **Settlement itself fails** (process killed, DB error): the reservation stays held until the day ends. That over-counts and never under-counts; logged as `[kerbie] settle failed` with the error class only. No sweeper (my call: at worst one turn's reservation per failure, and the row resets at midnight).
10. **Order of the route after this slice** (the only DB work before the first token is session, rate limit and reservation, per the phase's quality bar): validate → kill switch → session → burst rule + quota → Turnstile → **reserve** → model → stream → `waitUntil(settle)`.
11. **The kill switch and the caps are separate.** The global cap closes Kerbie for the rest of the London day only; the kill switch is still the manual off. `GET /api/kerbie/status` also returns `available: false` when today's global row is at the cap, so the launcher shows the unavailable state before anyone types (one cached read, the same 30-second cache as the switch).

### Housekeeping and closure

12. **Account closure:** `closeAccountRows` sets `ai_usage.user_id` to null for the user (the counts stay for the business totals, with no link to a person) and deletes their `ai_spend` rows (`scope = 'user:<id>'`, exact match).
13. **Retention** (my call): `ai_spend` rows older than 7 days and `ai_usage` rows older than 13 months are deleted by `deleteExpiredRows`. Thirteen months gives a year-on-year comparison for Phase 9.

### Reporting

14. **`vp run kerbie:usage -- [--days 7] [--env dev|prod]`** prints, per London day: turns, total cost, average and p95 cost per turn, cache-read share of input, TTFT p50/p95, outcome counts, don't-know rate, handoff rate, and the top 10 pages by turns and by don't-know rate; plus today's global spend against the cap. Read-only, no text. This is what cost.md's rule 4 ("measure, don't guess") reads from.

### The plan documents

15. **phase.md** is updated in this PR: the 7.3 row becomes "`ai_usage` logging (tokens, model, latency, cost, page, don't-know and handoff signals; no message text), daily message quota, per-subject and global daily spend caps, atomic reserve-then-settle"; the "No DB bottleneck" bar drops the `messages (thread_id, created_at)` index and "one write for messages"; "Fast" keeps "context stays small" but drops "thread summary"; the testing table's 7.3 rows lose "messages … stored" and "summaries run as jobs". `architecture.md` and `cost.md` in `plan/scope/kerbie-foundation/` (local only, never staged) get the same correction by hand. Signed replies stay, since history still lives in the browser.

### Dependencies

16. None new.

## Tests

From [phase.md](phase.md)'s 7.3 rows (as amended), plus:

- **Unit:**
  - `worstCaseMicros` for 1 and 3 steps on each priced model; it is never below `costUsd` of any usage that fits inside its bounds (property-style over a few fixtures);
  - `costUsd` → micros rounding (up, integer);
  - don't-know and handoff detection on fixture replies (exact sentence, sentence inside a longer reply, contact link vs a Kerb link, neither);
  - page id: a known route id passes, a URL, an unknown id or one with a query string becomes null;
  - the prefix-token constant is at least the knowledge-size estimate plus the prompt;
  - a usage row built from a turn containing a known phrase has the phrase in no field; the settle-failure log line has no text.
- **Integration (mock model, real Postgres):**
  - a turn writes exactly one `ai_usage` row and settles `ai_spend` (reserved back to 0, spent = cost, turns counted once) for the subject and global rows;
  - no DB writes before the first streamed chunk except session, rate limit and reservation (query-log assertion), and the settle is one transaction;
  - over the message quota → `429 daily_limit`, model not called;
  - personal cap: with `spent` set near the cap, the next request → `429 daily_limit`, model not called, no reservation left behind;
  - global cap → `503 unavailable`, and the subject row is unchanged (rolled back);
  - **two concurrent requests at the cap** (room for exactly one reservation): one streams, the other is refused;
  - an aborted stream settles (outcome `aborted`), reservation released;
  - a provider error before the first word settles and returns `502 failed`;
  - `status` returns unavailable when the global row is at the cap;
  - raising `daily_cap_micros` reopens a capped day once the cache expires; `kerbie:cap` writes a `kerbie.cap_changed` audit row;
  - account closure nulls `ai_usage.user_id` and deletes the user's `ai_spend` rows; housekeeping deletes old rows only;
  - a guest and a signed-in user get different subject rows; two guests on one IP share one.
- **Component:** the panel sends `page` with the current route id.
- **E2E:** none new (the 7.2 guest journey still passes; local only, mock model).

## After merge (Damion)

1. Run 0042 on `dev` (which is staging) before reviewing the preview: previews never run migrations.
2. Set the global cap to what the budget allows with `kerbie:cap` (starts at $5 a day); change the quota or personal cap in config if the starting numbers are wrong.
3. Once it's live on staging and the cap has held for a few days, set a monthly limit in the Claude Console (still the default) and decide on auto-reload.

## Left to the builder

- File layout inside `src/server/kerbie/` and `src/server/data/` (e.g. `ai-spend.ts`).
- How the route-id list is generated and imported.
- The `kerbie:usage` output format.
