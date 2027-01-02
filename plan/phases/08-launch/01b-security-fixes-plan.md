# 8.1b Security fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every 8.1a finding (F-001 to F-036) ends `fixed`, with a test that would have caught it, or `accepted`, with Damion's reason, and no ASVS or LLM result is `fail`.

**Architecture:** Five PRs from `staging`, in the spec's order. Each PR fixes its findings test-first, then updates `src/features/security/findings.ts` (`status`, `fixedIn` or `acceptedReason` and `wouldChange`) and the matching results in `src/features/security/results/*.ts` (`fail` → `fixed` or `accepted`, with the new test as evidence). The last PR sets `ALLOW_FAIL = false`.

**Tech Stack:** TanStack Start, Better Auth 1.7.32, Drizzle on Postgres, Vitest (unit, integration, component projects), Playwright E2E, GitHub Actions, Vercel.

**Spec:** [01b-security-fixes.md](01b-security-fixes.md) (approved by Damion, 2 Jan 2027), under [8.1](01-security-review.md).

## Global Constraints

- Logs carry codes, names and ids only: never a message, a value a user typed, a token, a key, an email or a URL's query string.
- Each fix has a test that fails without it.
- A result moves to `fixed` or `accepted` with its finding; never `fail` → `pass` by rewording a note.
- Accepted findings need `acceptedReason` and `wouldChange`, worded for a client reading the `/security` page.
- Branch per PR from `staging`: `slice/8.1b-1-logging`, `slice/8.1b-2-auth`, `slice/8.1b-3-headers`, `slice/8.1b-4-uploads`, `slice/8.1b-5-policies`.
- Stage files by name. Every commit and PR body carries the Opsed co-author line; PRs follow `plan/git-workflow.md`.
- `vp check` stops at formatting on the untracked `evals/kerbie/results/` files: use `vp lint` for types, and `vp check <paths>` for the changed files.
- Run test projects one at a time (`--project unit`, `component`, `integration`); the full parallel run times out under load.

## Review Focus

1. **An error whose cause chain holds the token, not the error itself** (Drizzle wraps the pg error): the F-035 logger must not print any argument's message or `cause`, only `logSafeError`'s fields. Task 1's test passes a `DrizzleQueryError`-shaped error whose `params` and `cause.message` hold the token.
2. **A provider code that isn't a code** (a Resend `name` with spaces, a Stripe `code` holding a URL): Task 2 keeps a provider code only when it matches `^[A-Za-z_]{1,64}$`; a test feeds a bad one and expects it dropped.
3. **A validation failure on a nested field** (`drivers.0.dateOfBirth`): Task 3 logs the path, not the value; its test uses a nested path and a value that must not appear.
4. **The digest on a quiet day and on a first day with no history**: Task 4 sends nothing when counts are zero, and uses the absolute threshold when there's no 7-day history.
5. **E2E on a preview's deployment URL instead of its branch URL** (1 Jan: purchases landed signed out on `/login`): Task 5's run must test the branch URL; the check is a preview deploy that starts E2E against `…-git-<branch>-…`.

---

## PR 1: logging and CI (`slice/8.1b-1-logging`)

Commit the spec and this plan in the first commit of this PR.

### Task 1: Better Auth's logger prints names and codes only (F-035)

**Files:**
- Create: `src/server/auth/auth-logger.ts`
- Modify: `src/server/auth/auth.ts` (the `betterAuth({ … })` options: add `logger`)
- Test: `src/server/auth/auth-logger.test.ts`, and one case in `src/server/auth/auth.int.test.ts`

**Interfaces:**
- Consumes: `logSafeError(error: unknown): { name: string; pgCode?: string; providerCode?: string }` from `src/server/auth/errors.ts` (Task 2 adds `providerCode`).
- Produces: `authLogger: Logger` (Better Auth's `Logger` type from `better-auth`): `{ log(level, message, ...args) }`.

- [ ] **Step 1: Write the failing unit test** `auth-logger.test.ts`:
  - `it("prints the message and an error's name and SQLSTATE, never its params or cause")`: build `const e = Object.assign(new Error("Failed query: select … params: TOKEN123"), { name: "DrizzleQueryError", params: ["TOKEN123"], cause: Object.assign(new Error("password authentication failed TOKEN123"), { code: "28P01" }) })`; call `authLogger.log!("error", "INTERNAL_SERVER_ERROR", e)` with `console.error` spied; assert the joined output contains `INTERNAL_SERVER_ERROR`, `DrizzleQueryError` and `28P01`, and `not.toContain("TOKEN123")`.
  - `it("drops arguments that aren't errors")`: `authLogger.log!("warn", "Rate limiting could not determine a client IP", { ip: "1.2.3.4" })` logs the message and not `1.2.3.4`.
  - `it("sends each level to the matching console method")`: error → `console.error`, warn → `console.warn`, info/debug → `console.info`.
- [ ] **Step 2: Run** `vp test --project unit src/server/auth/auth-logger.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `authLogger` in `auth-logger.ts`: output `["[better-auth]", level, message, ...args.filter(a => a instanceof Error).map(logSafeError)]`. The message is Better Auth's own constant string (checked: `ctx.logger.error("INTERNAL_SERVER_ERROR", error)`), so it's kept; arguments never are. Set `logger: authLogger` in `auth.ts` with a one-line comment naming F-035.
- [ ] **Step 4: Add the integration case** in `auth.int.test.ts`: `it("a session lookup the database refuses logs no token (F-035)")`. Make the session read fail (for example, stub the adapter's `findOne` for `sessions` to throw the Step 1 error with the real cookie token in `params`), call `getSession` with that cookie, and assert no `console.error`/`console.warn` call contains the token.
- [ ] **Step 5: Run** `vp test --project unit src/server/auth/auth-logger.test.ts` and `vp test --project integration src/server/auth/auth.int.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `fix(security): Better Auth logs names and codes only, never a query's params (F-035)`.

### Task 2: Provider codes survive into logs (F-036)

**Files:**
- Modify: `src/server/auth/errors.ts` (`logSafeError`), `src/server/email/send.ts` (`resendSender`), `src/server/jobs/runner.ts` (`safeError`)
- Test: `src/server/auth/errors.test.ts`, `src/server/email/send.test.ts`

**Interfaces:**
- Produces: `logSafeError(error) → { name: string; pgCode?: string; providerCode?: string }`; `class EmailProviderError extends Error { name = "EmailProviderError"; providerCode: string }` exported from `send.ts`; `safeError` returns `name`, then ` (pgCode)` or ` [providerCode]` when present.

- [ ] **Step 1: Write the failing tests** in `errors.test.ts`:
  - `it("keeps a Stripe error's type and code")`: an `Error` with `type: "StripeAuthenticationError"` and `code: "api_key_expired"` gives `providerCode: "StripeAuthenticationError:api_key_expired"`; use the real class from `stripe` (`new Stripe.errors.StripeAuthenticationError({ message: "x", type: "invalid_request_error" })`) if it constructs in tests.
  - `it("keeps an error's providerCode")`: an error with `providerCode: "validation_error"` gives it back.
  - `it("drops a provider code that isn't a code")`: `providerCode: "https://x.test/?k=1"` and `type: "Stripe bad value"` give no `providerCode`.

  In `send.test.ts`: `it("throws an EmailProviderError carrying Resend's error name")`: a fake Resend that returns `{ error: { name: "validation_error", message: "API key is invalid" } }` makes the sender throw `EmailProviderError` with `providerCode === "validation_error"`, and its `message` doesn't contain the key.
- [ ] **Step 2: Run** `vp test --project unit src/server/auth/errors.test.ts src/server/email/send.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `logSafeError` walks the same cause chain (depth 5) and takes the first of: an own `providerCode` string, or a `type` matching `^Stripe[A-Za-z]+Error$` (with `:code` when `code` matches `^[a-z_]{1,64}$`); each kept only if it matches `^[A-Za-z_:]{1,128}$`. `resendSender` throws `new EmailProviderError(error.name)` instead of the plain `Error`. `safeError` appends ` [providerCode]`.
- [ ] **Step 4: Run** the Step 2 command, then `vp test --project integration src/server/jobs`. Expected: PASS (the runner's existing tests still match, or are updated to the new suffix).
- [ ] **Step 5: Commit** `fix(security): log the provider's error code for refused email and Stripe calls (F-036)`.

### Task 3: Validation failures are logged by field name (F-032)

**Files:**
- Modify: `src/server/data/define.ts` (`defineWrite`, the `!parsed.ok` branch)
- Test: `src/server/data/define.int.test.ts`

**Interfaces:**
- Produces: one `console.warn("[validation]", action, fieldPaths.join(","))` per rejected write, where `action` is `options.limit?.action ?? options.idempotent?.action ?? "write"`.

- [ ] **Step 1: Write the failing test** `it("logs a rejected write's field paths, never the values (F-032)")`: a `defineWrite` with a schema `{ drivers: z.array(z.object({ dateOfBirth: z.iso.date() })) }` and `idempotent: { action: "test.validate" }`, called with `dateOfBirth: "not-a-date-SECRET"`; assert `console.warn` was called with `"[validation]"`, `"test.validate"` and a string containing `drivers.0.dateOfBirth`, and that no call contains `SECRET`.
- [ ] **Step 2: Run** `vp test --project integration src/server/data/define.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the warn line in the `!parsed.ok` branch, from `Object.keys(error.fields)`. A `Rejected` returned by `run` (a business rule, not malformed input) isn't logged.
- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then update `plan/engineering.md`'s line "**Validation failures and rejections are returned, not thrown, and not logged.**" to say malformed input is logged by field path (the 8.1a evidence quotes this line: change that evidence in Task 6 to point at the test).
- [ ] **Step 5: Commit** `fix(security): log validation failures by field path (F-032)`.

### Task 4: A daily digest emails Damion when failures jump (F-033 partial fix)

**Files:**
- Create: `src/server/jobs/error-digest.ts`
- Modify: `src/server/jobs/daily.ts` (add `"ops.error_digest"` to `DAILY_JOBS`, last), `src/server/jobs/handlers.ts`, `src/server/jobs/types.ts` (the `JobType` union), `src/server/email/registry.ts` (template `opsErrorDigest`), `src/server/env.ts` (optional `OPS_ALERT_EMAIL`), `.env.example`
- Test: `src/server/jobs/error-digest.int.test.ts`

**Interfaces:**
- Produces: `countFailures(db: Db, from: Date, to: Date): Promise<{ jobs: number; signIns: number }>` (jobs with `status` in `failed`/`dead` and `updatedAt` in the window; `security_events` of type `sign_in_failed` or `two_factor_failed` in the window); `shouldAlert(today: Counts, history: Counts[]): boolean`; `errorDigestHandler(job, { db, deps, now }): Promise<HandlerResult>`.

- [ ] **Step 1: Write the failing tests** in `error-digest.int.test.ts`:
  - `it("alerts when today's count is over three times the 7-day average and at least 10")` (pure `shouldAlert`: history of seven days at 2 jobs, today 12 → true; today 6 → false).
  - `it("alerts on a first day over the absolute threshold")`: no history, today 10 → true; today 9 → false.
  - `it("sends nothing on a quiet day")`: zero failures → the handler returns `{ skipped: "no alert" }` and queues no email.
  - `it("queues one email to OPS_ALERT_EMAIL with the counts only")`: seeded failures over the threshold → one `email.send` job whose `to` is the env address and whose params hold numbers, no user ids or emails.
  - `it("skips when OPS_ALERT_EMAIL isn't set")` → `{ skipped: "no alert address" }`.
- [ ] **Step 2: Run** `vp test --project integration src/server/jobs/error-digest.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Window: the 24 hours before `now`; history: the seven 24-hour windows before that. Alert when `today > 3 × average && today >= 10` for either count, or the first-day rule. The email: subject "Kerb: failures up today", body with the two counts, the 7-day averages and "Check Vercel's logs". The job runs last in `DAILY_JOBS`, so it sees the day's other failures.
- [ ] **Step 4: Run** the Step 2 command, then `vp test --project integration src/server/jobs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ops): daily failure digest email (F-033 partial fix)`.

### Task 5: E2E starts after a deploy, on the branch URL, and finishes (CI)

**Files:**
- Modify: `.github/workflows/e2e.yml`
- Possibly create: `scripts/e2e-branch-url.ts` (resolves a deployment's branch alias)

- [ ] **Step 1: Find why no deploy starts E2E.** There has never been a `repository_dispatch` run (`gh run list --workflow e2e.yml --event repository_dispatch` is empty). Check Vercel's docs for the setting that sends `vercel.deployment.success` to GitHub, and what its `client_payload.url` holds (deployment or branch URL). Write down the finding in the PR body.
- [ ] **Step 2: Make a preview deploy start E2E against its branch URL.** Prefer Vercel's repository dispatch if its payload carries the branch URL or enough to find it; otherwise trigger on `deployment_status` (state `success`, environment Preview or Staging) and resolve the branch alias with the Vercel API (`GET /v13/deployments/{id}` aliases) using a `VERCEL_TOKEN` secret Damion adds. Keep `workflow_dispatch` with `url` and `grep`. Keep the production guard unchanged.
- [ ] **Step 3: Shard the full suite** into 3 jobs (`playwright test --shard=${{ matrix.shard }}/3`), each with `timeout-minutes: 20`, and keep the report upload per shard.
- [ ] **Step 4: Verify on this PR's own preview:** a push to the PR starts E2E without a manual dispatch, the log's `Testing` line names the `…-git-slice-81b-1…` URL, and all shards finish inside their limit. Failures that are pre-existing (the staff account, if Damion hasn't fixed it) are listed in the PR body, not fixed here.
- [ ] **Step 5: Commit** `ci(e2e): start after each deploy on its branch URL, and shard the suite`.

### Task 6: Record the results and the inventory (F-031, and PR 1's findings)

**Files:**
- Create: `security/logging.md` (F-031)
- Modify: `src/features/security/findings.ts`, `src/features/security/results/v16.ts`, `plan/phases/08-launch/phase.md` (8.1b row: "in progress, PR 1")
- Test: `src/features/security/security.test.ts` (existing checks)

- [ ] **Step 1: Write `security/logging.md`:** a heading `# What Kerb logs, and where`, then one row per store (Postgres `security_events`, `audit_log`, `ai_usage`, `kerbie_topics`, `jobs.last_error`; Vercel function logs; the daily digest email): what goes in, the format, who can read it, how long it's kept. Pull the retention values from the code or engineering.md; none invented.
- [ ] **Step 2: Update the findings:** F-031, F-032, F-035, F-036 → `status: "fixed"`, `fixedIn: "#<PR>"`. F-033 → `status: "accepted"`, with `acceptedReason` ("Vercel's log drains need a paid plan. A daily job emails the operator when failed jobs or failed sign-ins jump, so a spike is noticed within a day.") and `wouldChange` ("Real customers, or a paid Vercel plan: then logs go to a drain with alerting.").
- [ ] **Step 3: Update the results in `v16.ts`:** V16.1.1 and V16.2.3 → `fixed` (evidence: `security/logging.md`, contains its heading); V16.2.5 → `fixed` (evidence: Task 1's test names); V16.3.3 → `fixed` (Task 3's test); V16.3.4 → `fixed` (Task 2's tests); V16.4.3 → `accepted` (evidence: Task 4's test). Reword each note to say what's true now.
- [ ] **Step 4: Run** `vp test --project unit src/features/security`. Expected: PASS, and the summary shows 6 fewer `fail`.
- [ ] **Step 5: Run the PR checks:** `vp lint`, `vp check <changed paths>`, `vp build`, then the unit, component and integration projects one at a time. Expected: no errors; all pass.
- [ ] **Step 6: Commit, push, open the PR** into `staging` with the template (Slice: the spec; Done when: the PR 1 rows; Checks: the runs above), the Opsed co-author line, and the E2E trigger finding from Task 5.

---

## PR 2: sign-in and sessions (`slice/8.1b-2-auth`)

Detailed when PR 1 has merged. Tasks, in order:

1. **F-021** versioned scrypt hash (N=2^17, r=8, p=1) with rehash on sign-in.
2. **F-025** `account.encryptOAuthTokens: true` and the backfill.
3. **F-034** `vp run auth:reencrypt` (TOTP secrets, backup codes, OAuth tokens), with the runbook order.
4. **F-002** `__Host-` cookie names.
5. **F-010** the Kerb-words password check.
6. **F-012 + F-016** the change-password section and the password-changed email.
7. **F-017 + F-018** the 30-day absolute lifetime; the sessions list and "Sign out everywhere else"; staff "End all sessions", audited.
8. Re-check F-013 and F-014 against Better Auth 1.7.32; record F-011, F-013, F-014 and F-019 as accepted (or fixed, if support turns up).

## PR 3: headers (`slice/8.1b-3-headers`)

1. **F-003** COOP and CORP, checked against the Google and Stripe pop-ups; the staging ZAP job passes.
2. **F-026** `base-uri 'none'`; **F-005** `charset=utf-8` on JSON routes.
3. **F-004** the CSP report endpoint (directive and host only, rate limited).
4. F-006 accepted.

## PR 4: uploads and outbound calls (`slice/8.1b-4-uploads`)

1. **F-007** the `.xlsx` uncompressed-size cap, with a zip-bomb fixture.
2. **F-009** `ResponseContentDisposition` with a sanitised filename.
3. **F-030** `redirect: "error"` on outbound fetches.
4. F-008 and F-028 accepted.

## PR 5: policies and supply chain (`slice/8.1b-5-policies`)

1. **F-020** `security/keys.md` (from the rotation dry run); **F-029** the patching time frames and a release SBOM job.
2. **F-022** `security/data-classification.md`; **F-027** the business-limits table and its constants test; **F-015** the 2FA-reset identity checks.
3. `pnpm.overrides` for `semver` ≥ 6.3.2 and `uuid` ≥ 11.1.1.
4. F-001, F-023, F-024 accepted.
5. `ALLOW_FAIL = false`; the unit test proves no result is `fail`; `phase.md`, `build-plan.md` and the spec's status updated.
