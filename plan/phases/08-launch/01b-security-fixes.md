# 8.1b Security fixes: every 8.1a finding fixed or accepted

**Status:** draft for Damion, 2 Jan 2027. Part of [8.1](01-security-review.md); the rules come from its [Fixes (8.1b)](01-security-review.md#fixes-81b) section.

## Goal

8.1a recorded 36 findings (6 medium, 30 low, none critical or high) in `src/features/security/findings.ts`. 8.1b leaves none open: each is **fixed**, with a test that would have caught it, or **accepted** by Damion, with its reason and "what would change this". When it's done, no ASVS or LLM result is `fail`, and a unit test keeps it that way (`ALLOW_FAIL = false`).

Why it matters: the 8.1c `/security` page shows every result, accepted risks included, to Opsed's prospective clients. An accepted risk is fine on that page; a vague one isn't. Each reason has to stand up when a client reads it.

## Scope

- Every finding F-001 to F-036, as decided below.
- CI gaps found while testing 8.1a's rotation: E2E doesn't start after a deploy, and the full suite runs past its 15-minute limit.
- The two moderate Dependabot alerts (`semver` 6.3.1, `uuid` 8.3.2, both transitive). The five high `vite-plus` alerts are already fixed on `staging` (1.12.0, #197) and close at the next release.

**Anti-goals:**
- Accepting a finding to save effort when the fix is cheap. The split below was agreed finding by finding.
- A fix without a test. A policy document counts as the fix only for findings that ask for documentation, and then the evidence check (the document exists and contains its text) is its test.
- Changing a `fail` to `pass` by rewording a note. A result moves to `fixed` or `accepted`, with its finding.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | One spec, one plan, five PRs by area | One document for every decision; each PR small enough to review |
| B | Five separate slices, each with a spec and plan | Decisions spread over five documents; only worth it if the groups were weeks apart |
| C | One PR | About 40 files across sign-in, headers and logging: hard to review, and against 8.1's "split by area" rule |

Damion chose A on 2 Jan 2027.

## The five PRs

Each is a PR from a fresh branch off `staging`, in this order. Logging goes first because F-035 is the most serious finding still live, and its E2E fixes help every later PR. Sign-in goes second because it holds the other two code mediums (F-034, F-021).

| PR | Branch | Findings |
|---|---|---|
| 1. Logging and CI | `slice/8.1b-1-logging` | F-035, F-036, F-031, F-032, F-033 (accepted, with a partial fix); E2E trigger and timeout |
| 2. Sign-in and sessions | `slice/8.1b-2-auth` | F-034, F-021, F-002, F-010, F-012, F-016, F-017, F-018, F-025; accepted F-011, F-013, F-014, F-019 |
| 3. Headers | `slice/8.1b-3-headers` | F-003, F-004, F-005, F-026; accepted F-006 |
| 4. Uploads and outbound calls | `slice/8.1b-4-uploads` | F-007, F-009, F-030; accepted F-008, F-028 |
| 5. Policies and supply chain | `slice/8.1b-5-policies` | F-015, F-020, F-022, F-027, F-029; the two moderate alerts; accepted F-001, F-023, F-024; then `ALLOW_FAIL = false` |

## Decisions: fixed

Each row's test must fail without the fix. The finding moves to `fixed` with the PR number; its result(s) move from `fail` to `fixed`, with the test as evidence.

### PR 1: logging and CI

| Finding | The fix | Its test |
|---|---|---|
| **F-035 (medium)** Better Auth's error log prints a failed query's parameters, the session token among them | Give Better Auth a `logger` that prints the level, the message and, for an error, only its name and Postgres code (the same shape as `logSafeError`), never its other arguments | A failed session lookup (the database refusing) logs no token: spy on `console.error`, assert the token string never appears |
| **F-036** A refused Resend or Stripe call is logged as a bare `Error` | `safeError`/`logSafeError` keep a provider's code: Resend's `error.name` (e.g. `validation_error`), Stripe's `type` and `code` (e.g. `StripeAuthenticationError`). Codes only, never a message | A Resend refusal and a Stripe auth error each log their code and no key or message |
| **F-031** No single inventory of what's logged where | A section in `plan/engineering.md` (or its own `security/logging.md`): each store (security_events, audit_log, ai_usage, Vercel function logs), what goes in it, its format and how long it's kept | The evidence check: the document exists and contains its heading |
| **F-032** Validation failures aren't logged | Log a rejected validation as `[validation] <server fn> <field names>`: which fields failed, never their values. One line per request | A rejected input logs its field names and not the value typed |

### PR 2: sign-in and sessions

| Finding | The fix | Its test |
|---|---|---|
| **F-034 (medium)** Rotating `BETTER_AUTH_SECRET` locks out every 2FA user | A script, `vp run auth:reencrypt`, that takes the old and new secrets from the shell and re-encrypts, in one transaction, everything Better Auth encrypts with the secret: TOTP secrets, backup codes, and the Google tokens once F-025 encrypts them. The runbook order: run the script, then deploy the new secret | Integration: enrol 2FA with secret A, run the script A → B, verify a TOTP code under B; a wrong old secret changes nothing and exits non-zero |
| **F-021 (medium)** scrypt below OWASP's minimum cost | Custom `password.hash`/`verify` with OWASP's parameters (N=2^17, r=8, p=1), in a versioned format so old hashes still verify. A successful sign-in with an old-format hash rehashes it | A new hash uses the new parameters; an old hash still signs in and is rewritten in the new format |
| **F-002** Cookie prefixes | The session cookie uses `__Host-`, and Kerbie's pass cookie gets a prefix (`__Host-` where it's path `/`). This signs everyone out once; fine before launch | The `Set-Cookie` names carry the prefix on HTTPS |
| **F-010** Passwords aren't checked against Kerb-specific words | Refuse a password that is mostly "kerb", "insurance", "opsed" or the user's own email name, alongside the breached-password check | Each of those is refused with the existing message style; an ordinary strong password passes |
| **F-012** No change-password screen | An account settings section: current password, new password, then the F-016 email. Better Auth's `changePassword`, with its option to end other sessions offered as a tick box | Component + integration: wrong current password refused; change works; other sessions end when ticked |
| **F-016** No email when a password changes | An email (template in the registry) after a change or a reset: "Your password was changed", with the help link | The email is queued on change and on reset, and names no password |
| **F-017** No absolute session lifetime or stated parallel-session limit | An absolute lifetime (30 days from sign-in, whatever the sliding refresh does), enforced in the session lookup. The parallel-session policy is written down: no cap, because customers can see and end theirs (F-018) | A session older than the absolute limit is refused even if recently used |
| **F-018** Customers can't see their sessions; admins can't end a customer's | An account settings list: device (from the user agent), last used, "This device", and "Sign out" per row and "Sign out everywhere else". Staff admins get "End all sessions" on a customer record, audited | Component + integration: a customer sees and ends their own sessions only; an admin's action ends the customer's and writes an audit row |
| **F-025** Google's OAuth tokens stored in plain text | `account.encryptOAuthTokens: true`, plus a one-off backfill that encrypts existing rows (or clears them: Kerb never uses them) | A new Google sign-in stores no plain token; the backfill leaves none |

### PR 3: headers

| Finding | The fix | Its test |
|---|---|---|
| **F-003** No COOP or CORP | `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin` in the route rules, checked against Stripe's and Google's pop-ups first (COOP `same-origin-allow-popups` if a pop-up breaks). This also lets the staging ZAP job pass | The live headers check (`@readonly`) asserts both; E2E sign-in with Google and the Stripe payment still pass |
| **F-004** CSP violations aren't reported | A `report-to`/`report-uri` endpoint that logs the directive and blocked host only, rate limited | A POSTed report is logged without its page URL's query string |
| **F-005** JSON responses have no charset | `application/json; charset=utf-8` on Kerb's JSON routes | A unit or header test per JSON route family |
| **F-026** `base-uri 'self'` | `base-uri 'none'` | The live headers check asserts it |

### PR 4: uploads and outbound calls

| Finding | The fix | Its test |
|---|---|---|
| **F-007** `.xlsx` unzipped with no size cap | Check each entry's uncompressed size and the total before parsing; refuse above a stated cap | A zip bomb fixture is refused with the import's error message |
| **F-009** Claim files open without a filename | The presigned GET sets `ResponseContentDisposition` with a safe filename (`attachment` for PDFs if that reads better, `inline` for images) | The presigned URL carries the header; the filename is sanitised |
| **F-030** Outbound fetch follows redirects | `redirect: "error"` (or `"manual"`) on the server's outbound fetches | A fetch to a test server that redirects fails instead of following |

### PR 5: policies and supply chain

| Finding | The fix | Its test |
|---|---|---|
| **F-015** The identity checks before a 2FA reset aren't written down | A runbook section: what staff check before `auth:reset-two-factor` | Evidence check |
| **F-020** No key-management policy or crypto inventory | `security/keys.md`: every secret and key, what it protects, where it lives, how to rotate it (from the dry run), how often | Evidence check |
| **F-022** No data classification | `security/data-classification.md`: each kind of data, its protection level, where it's stored, who can see it | Evidence check |
| **F-027** Business limits aren't in one place | A table of every limit (rate limits, quotas, spend caps, upload sizes, lockouts) with its value and source file | Evidence check, plus a unit test that the documented values match the code's constants where they're exported |
| **F-029** No patching time frame; SBOM not kept current | The policy (for example: critical 48 hours, high 7 days, moderate 30 days) in `security/keys.md` or its own file; a CI job that regenerates the SBOM on each release | Evidence check; the SBOM job runs in CI |
| Dependabot moderates | `pnpm.overrides` for `semver` ≥ 6.3.2 and `uuid` ≥ 11.1.1, checked that their parents still work | `pnpm audit` shows neither |

## Decisions: accepted

Damion accepted each on 2 Jan 2027. Each gets `status: "accepted"`, `acceptedReason` and `wouldChange`, written for a client reading the page, and its result(s) move to `accepted`.

| Finding | Reason (summary) | What would change this |
|---|---|---|
| **F-008 (medium)** Uploads aren't scanned for malware | Serverless has no scanner. Uploads are images and PDFs only, checked by their first bytes, re-encoded (images) and opened by staff in the browser | Real customers, or a file type a desktop app opens |
| **F-011 (medium)** 2FA is optional for customers | Kept optional on purpose: no after-purchase prompt either. Staff 2FA is required | Real customers, or payouts to customers' own accounts |
| **F-033 (medium)** No separate log system with alerting | Vercel's log drains need the Pro plan. Partial fix in PR 1: a daily job that emails Damion when error counts jump | A paid plan, or real customers |
| **F-001** A payout needs no second approver | A demo with one claims handler per claim | Real money, or more than one handler |
| **F-006** API routes redirect HTTP rather than refuse it | Vercel redirects before the app sees the request, and HSTS is on | A host that lets the app see plain HTTP |
| **F-013** A TOTP code can be reused within its 30 seconds | Attempts are rate limited and locked out; Better Auth has no hook to remember a used step | Better Auth adding one, or real customers |
| **F-014** Backup codes are encrypted, not hashed | Better Auth only stores them plain or encrypted, because it decrypts them to check one; encrypted is the stronger of the two | Better Auth supporting hashed codes |
| **F-019** The step-up 2FA check keeps the same session token | Fixed inside Better Auth; the check stamps the session server side | Better Auth rotating the token on step-up |
| **F-023** Quote answers and Kerbie's thread in sessionStorage | A design choice: per tab, gone when the tab closes, and nothing kept on the server | Storing anything more sensitive there |
| **F-024** The postcode in the quote's URL | Only the postcode, which alone doesn't identify a person | Adding anything else to the URL |
| **F-028** No enforced outbound allowlist | Serverless has no egress control; outbound hosts are fixed in code, and F-030 stops redirects | A host with egress rules |

If, while building PR 2, Better Auth turns out to support F-013 or F-014, the builder fixes it instead and tells Damion.

## CI (PR 1)

- **E2E after a deploy:** `e2e.yml` listens for Vercel's `vercel.deployment.success`, but no deploy started it in the 1 Jan runs. Find why (Vercel's repository dispatch setting, the event name, or the branch the workflow file is read from) and fix it, or start E2E from the `deployment_status` event instead. Damion does any Vercel dashboard step.
- **The full suite's time limit:** 169 tests ran past 15 minutes on a preview. Raise the limit and/or shard the run so the full suite finishes, and keep `grep` for single tests.
- **The staff E2E account** (`E2E_STAFF_EMAIL`) was refused sign-in on 1 Jan. Damion checks it; the test stays as it is.

## Tests

| Layer | What |
|---|---|
| Unit | No result is `fail` (`ALLOW_FAIL = false`, last PR); every accepted finding has `acceptedReason` and `wouldChange` (the existing check) |
| Unit / integration / component | Each fix's test, in the tables above |
| E2E | The live headers check asserts the new headers; Google sign-in and Stripe payment still work with COOP |
| Manual | Damion: a password change and its email; the sessions list on a phone and a laptop; a PDF certificate still renders |

## After merge (Damion)

- Approve the wording of each accepted risk when its PR is reviewed: it goes on the public page.
- PR 1: any Vercel dashboard step for the E2E trigger; check the staff E2E account.
- PR 2: every signed-in user, staff included, signs in again once (the cookie prefix). Staff re-enrol nothing: 2FA survives.
- After PR 5: the release to `main` brings the Dependabot ignore rule and closes the five `vite-plus` alerts.

## Left to the builder

- The exact log line formats, within "codes and names only, never values".
- The absolute session lifetime (30 days unless something in the code argues otherwise) and the `.xlsx` size cap.
- Whether F-009 uses `attachment` or `inline` per file type.
- Whether F-025 encrypts existing tokens or clears them.
- Where each policy document lives (`security/` unless an existing file fits better).
- The patching time frames, within "critical and high fast, moderate within a month".
