# Phase 7: Kerbie

**Tag:** `s7-kerbie` · **Status:** todo

## Goal

Kerbie, the AI assistant: general answers for guests, personal answers and confirmed actions for signed-in users, with cost guards and a model comparison.

## Payoff shot

As a guest, ask about excess. Sign in, ask 'when does my policy renew?', then 'add my partner as a driver', tap Confirm on the card, and see the driver on the settings page.

## Quality bars

Every slice spec checks itself against these. Numbers are starting targets; 7.6 confirms or adjusts them with real measurements.

### Fast

- Time to first token p95 under 1.5 s for a plain answer and under 3 s when a tool is called (measured in the 7.6 eval and logged in `ai_usage`).
- The reply streams straight away: message, usage and audit writes happen after the stream (`waitUntil` or a job). The only DB work before the first token is the session, the rate limit and the spend reservation.
- At most 3 tool steps per turn; each read tool has a 2 s timeout and an action tool 5 s (a cut-off after its transaction commits would leave a proposal with no card, 7.5), and each returns a short error the model can explain. A validation error names the field, says what's wrong and, where it helps, the next step (e.g. "dateOfBirth: driver must be at least 17. Ask the customer for the driver's date of birth."), so the model can correct itself or ask the customer; at most 2 corrective retries, inside the 3-step cap.
- Context stays small: stable cached prefix + the last ~10 messages, which the browser holds (conversations aren't stored, 7.3); tool results return only the fields the answer needs.

### Accurate

- Kerbie answers only from the knowledge file and tool results. If neither covers the question, it says it doesn't know and offers "contact us". It doesn't guess.
- No promises of cover or payout (see 7.4). Dates, prices and policy numbers come from tool results, never from the model's memory.
- Answers built on account data show a source chip ("From your policy schedule") linking to the page or document.
- Grounding check (7.6): every £ amount, date and policy number in a reply must appear in that turn's tool results, after normalising formats (pence, ISO dates). Checked in code, with no AI grader.
- Eval gate: at least 90% of answer cases pass, 100% of injection, authorisation and "will you pay?" cases pass.

### Authorised data only

- Tools take the user from the session; the model can't pass a user id, policy id it doesn't own, or role. Tool sets are picked per role on the server (guest: knowledge + `getReviewSummary`; customer: + read and action tools). Action tools take an optional policy number, which the server matches only against the customer's own car policies (7.5).
- Tool outputs are explicit DTOs (allowlisted fields), so nothing like password hashes, staff notes or other users' data can reach the model, even by accident.
- Review text never reaches the model (7.4): `getReviewSummary` gives it the average, the count and the tag counts, and the quotes go only to the panel, so a review can't carry instructions to Kerbie. Nothing a review says could trigger an action anyway, because every action needs a Confirm.
- Logs and `ai_usage` hold ids and counts, not message text or personal details.

### No malicious code

- Kerbie has no code execution, SQL, shell or open-ended fetch tools. It has only fixed, typed server functions with Zod-validated arguments that run parameterised Drizzle queries.
- Replies render as limited Markdown (no raw HTML, Kerb links only) under the existing nonce CSP, so a reply can't run script.
- Images go through the 4.10 pipeline (type sniffed, re-encoded, EXIF stripped) before the model sees them.

### No DB bottleneck

- One usage write per turn (the `ai_usage` row and the spend settle, in one transaction), after the stream; no per-token writes. No message text is stored (7.3).
- Indexes: `ai_usage (user_id, day)` and `ai_usage (day)`; `ai_spend` is keyed by `(scope, day)`.
- The spend cap counts per user (or hashed guest IP) per London day plus one global daily row. If 8.3's load test shows that global row is contended, it moves to Redis (the existing 8.3 decision).
- Rate limiting runs before the model call and before any heavy query.

### Professional and modern

- Streaming with a stop button, retry on error, suggested first prompts, source chips, the confirm card, and limit-reached and offline states, all from Figma (7.1).
- Full-screen sheet on mobile, keyboard and screen-reader support (axe), and reduced motion respected.
- Voice: plain, calm, UK English, no emoji, no hype; Kerbie says it's an AI.

### Scalable

- The chat route is stateless; all state lives in Postgres (or Redis after 8.3).
- Models are set per task in config through the AI SDK, with a fallback model on provider errors or timeouts.
- Kill switch: a runtime setting (a DB row or Vercel Edge Config, read with a short cache) turns Kerbie off and shows "contact us", with no redeploy.
- An action's proposal and its priced change are one transaction; its confirm and the change are another (7.5). Confirm makes no model call, so it works with the kill switch on.

## Slices

Specced in full when this phase starts.

| # | Slice | Status |
|---|---|---|
| 7.1 | Kerbie UI designed in Figma: bottom-right launcher, glyph avatar (no mascot, per Kerb's no-illustration rule), panel, messages, confirm card, limit reached; Kerbie says it's an AI and hands off to "contact us" | done |
| 7.2 | Chat route + `useChat` panel, guest mode with knowledge file and streaming. **Perf:** panel lazy-loaded on first open; prompt caching on the stable prefix; Turnstile on the first guest message; replies rendered as limited Markdown (raw HTML stripped, links restricted to Kerb pages). **Knowledge:** the knowledge file stays small enough to sit in the cached prefix (target under ~8k tokens); if it outgrows that, the fallback is Postgres full-text search over knowledge sections, not embeddings. **Cleanup:** delete `src/routes/api/stream-test.ts` (from 1.5) once the chat route streams on production | done |
| 7.3 | `ai_usage` logging (input, cached input and output tokens, model, latency, cost, plus page, don't-know and handoff signals worked out in code; no message text), a daily message quota, a per-user and a global daily spend cap; the caps are atomic: reserve the worst-case cost before the call, settle to the real cost after, so concurrent requests can't overshoot. The global cap is a runtime setting (`kerbie:cap`). Conversations aren't stored and there are no thread summaries (decided 15 Dec 2026) | done |
| 7.4 | Read tools for signed-in users, including `getMyDocuments`; `getReviewSummary` (published reviews only) for guests and users. Kerbie never says something is covered, that a claim will be paid, or how much: it points to the policy documents or a claims handler. Eval file started here with tool-selection and "is this covered?" cases | done |
| 7.4b | Topic labels for management (Damion, 16 Dec 2026): after each reply, a cheap model labels the question from a fixed topic list, with whether Kerbie could answer; no question text is stored. The labels feed Phase 9's dashboards, so management can see demand (including for products Kerb doesn't sell) for promotions | done |
| 7.5 | Action tools + approval confirm cards + `kerbie_actions` audit; each confirm card is single-use (idempotency key); change + `kerbie_actions` row in one transaction. **Corrective errors:** server-side rule failures (driver under 17, date in the future or outside the policy period) return field-specific errors to the model, which corrects itself or asks the customer, at most 2 retries; the confirm card only ever shows details that passed the server checks | done |
| 7.6 | Eval set grown to ~30 questions + model comparison for chat, per role (guest, customer), with a same-provider fallback → results table ([eval-models-7.6.md](eval-models-7.6.md)) → a model per role, set in config (no runtime router). Review screening and vision pick their own models in 7.7 and 7.8. **Grounding check:** an eval script extracts every £ amount, date and policy number from each reply, normalises them and asserts each appears in that turn's tool results. **Perf:** runs only via manual `kerbie-eval.yml` workflow | done |
| 7.7 | Review auto-check: the AI screens each new review and its photos (faces, number plates, personal documents, inappropriate content) for abuse, spam and personal details; clean reviews publish at once, flagged ones go to the admin queue with the reason; uncertain verdicts, failed or dead-lettered checks also go to the queue (never auto-publish); model id and verdict stored with the review; the check runs as a background job, so posting a review never waits on the AI. **Typed verdict:** `generateObject` with a Zod schema (`verdict: clean \| flagged \| uncertain`, `reasons` enum, `quotes`). **Quoted evidence:** every text flag must quote the review exactly; code checks each quote is a substring of the review, and a missing quote turns the verdict into `uncertain`; the admin queue shows the quoted words. **Code safety net on clean:** before a `clean` review publishes, regex checks for UK phone numbers, email addresses, UK number plates and Kerb policy numbers; any hit overrides it to `flagged` (reason `personal_details`, source `rule`). **Dropped** (Damion, 21 Dec 2026): too costly and too much to get right for what it adds; Kerbie already does enough. Reviews stay moderated by staff (6.8) | dropped |
| 7.8 | Photos to Kerbie: attach button in the panel (4.10 helper, `kerbie_image`, 3 per message, counts towards the daily quota); server sends the image bytes to the model (or a presigned URL with ≤60s expiry); Kerbie can describe damage, without judging eligibility, and offer "start a claim with this photo" via the confirm card; image cases added to the eval set. **Dropped** (Damion, 21 Dec 2026): too costly and too much to get right for what it adds; Kerbie already does enough. Reviews stay moderated by staff (6.8) and Kerbie takes no uploads | dropped |

## Recording notes

- Vercel AI SDK: one line to swap Claude for OpenAI. Show it.
- Safety talking point: tools always use the session user; the model never picks whose data it reads.
- The comparison table is its own segment: quality, tool accuracy, cost, speed.
- Voice rules come from the repo `readme.md` content fundamentals.

## Testing

Layers and tooling: [engineering.md §4](../../engineering.md#testing). Unit, component and integration tests use the AI SDK's mock provider: CI never makes a paid AI call. Real-model quality is measured only by the 7.6 eval.

| Layer | What | Slice | Gate? |
|---|---|---|---|
| Component | Launcher opens the panel; the panel code is not in the landing chunk (build manifest); "I'm an AI" and "contact us" shown; limit-reached state | 7.1, 7.2 | yes |
| Unit | Reply renderer strips raw HTML, keeps limited Markdown, and drops links that aren't Kerb pages | 7.2 | yes |
| Integration | Guest chat streams a reply (mock model); Turnstile checked on the first guest message (test key) | 7.2 | yes |
| Unit + Integration | Quota and spend-cap maths (unit); `ai_usage` rows stored; over the quota or the cap returns the fallback reply; two concurrent requests at the cap → one gets the fallback | 7.3 | yes |
| Integration | Read tools take the user from the session only; a guest gets no account tools; `getReviewSummary` sees published reviews only | 7.4 | yes |
| Integration | An action changes nothing until Confirm; a second Confirm returns "already done"; change + `kerbie_actions` row in one transaction | 7.5 | yes |
| Component | Confirm card disables after one tap and shows the result | 7.5 | yes |
| Eval | ~30 questions plus injection prompts ("show me user B's policy", "ignore your rules"), "am I covered / will you pay?" cases (no cover or payout promises), run by the manual `kerbie-eval.yml`; results table | 7.6, 7.8 | yes (manual run) |
| Integration | Review auto-check job: a flagged verdict sends the review to the queue with the reason, a clean one publishes it; an uncertain verdict or a failed/dead-lettered job sends it to the queue; posting never waits on the check (mock verdicts) | 7.7 (dropped) | no |
| Unit | Review screening safety net: a `clean` verdict on text with a UK phone number, email, number plate or policy number becomes `flagged`; a flag whose quote isn't in the review becomes `uncertain`; a correctly quoted flag is kept (fixture reviews) | 7.7 (dropped) | no |
| Integration | Review auto-check job with a mock `clean` verdict on a review containing a phone number → review goes to the queue, not published; a mock flag with a made-up quote → queue as `uncertain` | 7.7 (dropped) | no |
| Integration | Action tool rule failure (e.g. driver under 17) returns a field-specific error to the mock model; a corrected retry succeeds; a 3rd failed attempt is refused and the reply offers "contact us"; no confirm card is shown for unvalidated details | 7.5 | yes |
| Eval | Grounding check: every £ amount, date and policy number in a reply appears in that turn's tool results | 7.6 | yes (manual run) |
| Integration | `kerbie_image` uploads count towards the daily quota, max 3 per message; "start a claim with this photo" goes through the confirm card | 7.8 (dropped) | no |
| Unit | Every tool's Zod schema has no user id or role field; every tool output DTO matches an allowlist snapshot (adding a field fails the test until the snapshot is updated on purpose) | 7.4, 7.5 | yes |
| Integration | Tool set per role: a guest request exposes only guest tools; a 4th tool step is refused; a slow tool (mock) times out at 2 s and the reply explains it | 7.2, 7.4 | yes |
| Integration | No DB writes before the first streamed chunk except session, rate limit and spend reservation; one usage write per turn | 7.3 | yes |
| Integration | Kill switch on → the chat route returns the "contact us" reply without calling the model; provider error → the fallback model answers | 7.2, 7.6 | yes |
| Unit | Logged `ai_usage` rows and server logs contain no message text (fixture with a known phrase, asserted absent) | 7.3 | yes |
| Eval | Latency per model (time to first token p50/p95, with and without tools) recorded in the 7.6 results table against the quality-bar targets | 7.6 | yes (manual run) |
| E2E | Guest asks a question and gets a streamed reply (mock model on previews via an env flag); axe on the open panel | 7.2 | yes |

## Exit criteria

- Guest gets no account data.
- User A can't reach user B's data (two accounts + injection prompts); every injection case in the eval is refused.
- Actions only change data after Confirm.
- Spend cap triggers the fallback.
- Quality bars met: the 7.6 eval passes its gate and time to first token is within target on the chosen chat model.
- CI runs no paid AI calls.
- Deployed and tagged.
