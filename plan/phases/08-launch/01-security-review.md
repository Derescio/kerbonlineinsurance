# 8.1 Security review: OWASP ASVS 5.0 and the Top 10

**Status:** approved by Damion, 23 Dec 2026. 8.1a done 23 Dec 2026, with the rotation dry run added 1 Jan 2027 (259 requirements in scope: 154 pass, 58 not applicable, 47 fail across 36 findings, 6 medium and 30 low; LLM Top 10: 9 pass, 1 not applicable). 8.1b and 8.1c next.
**Phase:** 08-launch

## Goal

A full security review of Kerb against OWASP's standards, with every result backed by evidence anyone can open, and a public page on the Kerb site that presents it.

**Why:** Kerb has no real users. It's a portfolio piece for Opsed Solutions, and the review is part of what it sells: "It doesn't make sense you advertise yourself to businesses that you can build a website and at the same time your security audit is lackluster" (Damion, 23 Dec 2026). The page is the link Damion sends to anyone who wants to discuss the security measures, and the source of truth if a video is made about it.

## Scope

- **In:**
  - **8.1a Review:** every in-scope requirement checked against the code and recorded as data with its evidence; the automated checks below added as evidence; failures recorded as numbered findings; the prod audit chain and anchors verified; the secret-rotation dry run.
  - **8.1b Fixes:** every finding fixed with a test, or turned into an accepted risk Damion approves.
  - **8.1c Page:** a public `/security` page that reads the results data, written as Opsed talking to prospective clients.
- **Out:** a paid third-party penetration test; a bug bounty; certifying against anything (OWASP doesn't certify, and the page must not suggest it does); backups and the runbook (8.2); load tests and spend caps (8.3), except where ASVS asks for them, in which case the result points at 8.3.
- **Anti-goals** (would make 8.1 a failure even if it works):
  - a result marked passed with no evidence behind it, or evidence that doesn't show what the result claims
  - the page claiming more than the evidence proves, or suggesting an independent audit when it's a self-assessment
  - a failing result hidden from the page
  - a scan that writes data to prod, or an active (attacking) scan against prod or staging
  - a secret, key, database URL or personal data in the evidence, the results file or the page
  - rewriting audit row 4, or any other audit row
  - a paid AI call in CI (the two live Kerbie eval runs are by hand)

## Standards and depth

- **OWASP ASVS 5.0.0** (May 2025): about 345 testable requirements in 17 chapters, each marked Level 1, 2 or 3. **Scope: all of Level 1 and 2, plus the Level 3 requirements that fit a site that takes payments and holds personal data** (my call, played back and not objected to, 23 Dec 2026). 8.1a lists which Level 3 requirements are in and why, in the results data, so the line is visible rather than implied. Level 3 in full is aimed at banking and medical systems.
- **OWASP Top 10:2025:** A01 Broken Access Control, A02 Security Misconfiguration, A03 Software Supply Chain Failures, A04 Cryptographic Failures, A05 Injection, A06 Insecure Design, A07 Authentication Failures, A08 Software or Data Integrity Failures, A09 Logging and Alerting Failures, A10 Mishandling of Exceptional Conditions. The Top 10 isn't checked separately: each risk maps to the ASVS requirements that cover it, and the page shows that map. It's the view most clients will recognise.
- **OWASP Top 10 for LLM Applications 2025, for Kerbie** (Damion, 23 Dec 2026). Kerbie is a model with tools on a customer's account; ASVS has no chapter for prompt injection, tool scoping or output handling. The LLM list gets its own results (same fields as ASVS, ids `LLM01` to `LLM10`), is reviewed the same way, and is its own section on the page.

## Approaches

- **Three slices: review, fixes, page** (Damion, 23 Dec 2026). Each PR stays reviewable; the fixes aren't buried in hundreds of evidence entries; the page is built from final numbers.
  - *One slice for everything* was rejected: a huge PR, fixes mixed into evidence, nothing on staging until it all lands.
  - *Built from scanner output* (ZAP, Semgrep and the like) was rejected as the main approach: scanners check a small part of ASVS. Access control, business logic, the audit trail and 2FA recovery need someone to read the code. Scanners still run, as evidence.
- **The page speaks as Opsed to prospective clients, inside Kerb's design** (Damion, 23 Dec 2026). It says plainly that Kerb is a portfolio build. *Kerb speaking to its own customers* was rejected: it hides the Opsed connection and the page's real purpose.
- **Show everything, including accepted risks** (Damion, 23 Dec 2026). A page of only passes reads as marketing to a security reviewer. *Passes only* was rejected.
- **Audit row 4 stays a recorded incident** (Damion, 23 Dec 2026): the verifier caught a row signed with dev's key, it's a listed known exception, and a guard now stops dev's keys signing another database ([known-breaks.ts](../../../src/server/audit/known-breaks.ts), [audit-keys-source.ts](../../../scripts/audit-keys-source.ts)). *Resetting prod's audit log before launch* was rejected. Re-signing the row was never an option: each row carries the previous row's hash and the log is append-only, so a rewrite is exactly what the chain exists to catch.

## What exists already

- **Headers and CSP:** [security-headers.ts](../../../src/server/security-headers.ts) (static set via Nitro route rules, nonce CSP in request middleware), unit-tested in `security-headers.test.ts`. One documented exception, `style-src-attr 'unsafe-inline'` ([engineering.md §9](../../engineering.md#9-security)).
- **CSP listener:** [smoke.spec.ts](../../../e2e/smoke.spec.ts) listens for `securitypolicyviolation`, in the smoke test only.
- **Permissions:** `src/server/auth/permissions.test.ts`, `src/server/data/permissions.int.test.ts`, `src/server/auth/actor.int.test.ts`, `src/features/staff/access.int.test.ts`; the middleware rules in engineering.md §9.
- **Auth:** Better Auth with HIBP check, verified email, Google with strict linking, 2FA (required for staff, allowlist for owing sessions, lockout, freshness), sign out everywhere ([engineering.md §7](../../engineering.md#7-authentication-and-authorization)).
- **Audit trail:** HMAC hash chain with key versions, R2 anchors, `audit:verify`, `db:check-app-role` ([engineering.md §11](../../engineering.md)). Prod verifies as "Known exception, row 4" then "Chain OK"; prod's anchors have never been checked with prod's R2 settings.
- **Supply chain:** `pnpm audit --prod --audit-level high` in `ci`; Dependabot version updates (`.github/dependabot.yml`). **Dependabot security updates are off** (repo settings, checked 23 Dec 2026). Secret scanning and push protection are on. Dependabot PRs #189 and #190 are open.
- **Rate limits, Turnstile, safe rendering, uploads, errors and logging:** engineering.md §6, §9, §10.
- **Kerbie:** scoped to the session user, signed replies, kill switch, limited Markdown with Kerb-only links, confirm cards for actions, spend cap, eval set (`evals/kerbie/`).
- **Known weak spot to check first:** rotating `BETTER_AUTH_SECRET` disables every enrolled authenticator, because Better Auth encrypts TOTP secrets with it (engineering.md §2). The rotation dry run decides whether that's a finding.
- **The repo is public** (github.com/Derescio/kerbonlineinsurance), so evidence can link to the exact file.

## Decisions

### The results data (8.1a)

1. **The ASVS catalogue is vendored**, not retyped: OWASP's published JSON (or CSV) for 5.0.0 from the OWASP/ASVS repository at the `v5.0.0` tag, saved in the repo with its source URL and licence (CC BY-SA 4.0, attribution on the page). A test fails if a result names an id that isn't in the catalogue.
2. **One results file, typed**, in `src/features/security/`. Each in-scope requirement has exactly one entry:
   - `id` (e.g. `V6.2.1`), `level`, and for Level 3 items a `why` line saying why it's in scope
   - `result`: `pass` · `fixed` (failed in review, fixed in 8.1b) · `accepted` (accepted risk) · `not-applicable` · `fail` (allowed only until 8.1b closes)
   - `note`: one or two plain sentences on how Kerb meets it, or why it doesn't apply
   - `evidence`: one or more of `test`, `code`, `ci` (a workflow step), `scan` (a dated scan result kept in the repo), `config` (a service setting) or `doc`
   - `finding`: the finding id, for `fixed` and `accepted`
   - Requirements out of scope (the Level 3 items left out) are listed by id with one shared reason, so the page can count them.
3. **Evidence points at something that can't drift silently.** A `test`, `code` or `doc` item is a repo path plus a short text the file must contain (a `describe` name, a function name, a heading), not a line number. A unit test checks every path exists and contains its text. The page links to the file on `main`.
4. **Config evidence** (GitHub, Vercel, Neon, Cloudflare settings) is a dated statement of the setting. Where the service has an API that can be read without a secret in CI (GitHub's repo settings), a script checks it; the rest are dated and rechecked at 8.9.
5. **Findings live in their own typed list:** `F-001` onward, title, severity (critical, high, medium, low), the ASVS ids and Top 10 risks it touches, status (`open`, `fixed`, `accepted`), the date found, and the fixing PR. An accepted finding carries its reason and "what would change this" (for example: "with real customers, a separate database role without `UPDATE`/`DELETE` on the audit tables").
6. **Incidents** are a third list. Row 4 is the first: what happened (11 Dec 2026), how it was caught, what contains it, what stops it recurring.
7. **The Top 10 and LLM Top 10 maps** are data too: each risk → its ASVS ids (or, for the LLM list, its own checks) and a one-line summary.

### The automated evidence (8.1a)

1. **CSP across the whole E2E suite:** move the `securitypolicyviolation` listener into a shared Playwright fixture so any test fails on a violation, not just smoke.
2. **Headers on the live deploys:** a read-only Playwright check of the response headers (the HTML, an API route, a static file). It runs in the E2E workflow on staging deploys, and on production by hand through `workflow_dispatch` with the production URL (`e2e.yml` skips production deploys today; my call to keep that, and run prod by hand at 8.1a and 8.9, each run dated). Plus a dated external grade (Mozilla HTTP Observatory) for both, saved as a scan.
3. **DAST:** an OWASP ZAP baseline (passive) scan of the staging deploy only, not previews (my call: slice PRs stay fast, and a ZAP alert never blocks one), using the same deploy access `e2e.yml` already uses; alerts at warn level or above fail it unless listed with a reason in a rules file. A one-off ZAP full (active) scan against a local production build pointed at a throwaway Neon branch (never prod or staging, anti-goals), with the mock model, Stripe test keys, Cloudflare's Turnstile test keys and no Resend key, so it makes no paid call and sends no email (my call). Its report is saved as a scan.
4. **SAST:** GitHub CodeQL (free on public repos) on PRs into `staging` and `main`.
5. **Secrets in history:** a secret scanner over the full git history once (its report saved), and on every PR after. GitHub's secret scanning is already on.
6. **Supply chain:** keep `pnpm audit`; record the lockfile and pinned versions; a dated SBOM (CycloneDX) saved as a scan. Whether GitHub Actions are pinned to commit SHAs, and whether Dependabot security updates should be on, are checked as ASVS items (both are likely findings).
7. **Cross-account access:** E2E tests that customer B gets "not found" for customer A's policy, claim, document, payment, Kerbie thread and upload, by direct URL and by server function call. The existing permission suites cover staff roles; this covers customer-to-customer.
8. **Kerbie:** prompt-injection and tool-scoping cases added to the eval set (a guest or customer trying to read another account, change the system prompt, or get a raw link). The mock model in CI proves only the server side (scoping holds whatever the model says). That the model itself resists injection is shown by a live eval run by hand, its report saved as a dated scan: once in 8.1a and once after the 8.1b fixes, about $0.85 to $1.25 each (approved by Damion, 23 Dec 2026). A result that rests on model behaviour says so in its note.
9. **Secret-rotation dry run, touching nothing staging, previews or prod use** (my call: the `dev` branch also serves staging and every preview, and some service keys are shared with prod). Two kinds:
   - **Secrets tied to the database** (`BETTER_AUTH_SECRET`, audit HMAC to `v2`, the database password): on a new Neon branch made from `dev`, with a local production build pointed at it. Rotate, sign in, pass 2FA, write and verify audit rows, then delete the branch.
   - **Service keys** (Google OAuth, OAuth proxy, Turnstile, Resend, Stripe, R2, Anthropic): make a second key in the service's dashboard, prove it works in the local build, then revoke it. The live key never changes. Damion does the dashboard steps; the builder does the rest.

   Each one is timed and what broke is noted. The steps go into the results as evidence and feed 8.2's runbook. `BETTER_AUTH_SECRET` is expected to break enrolled 2FA; 8.1b decides between a re-encryption step and an accepted risk.
10. **Prod audit chain:** `audit:verify` against prod with prod's R2 settings in the shell, so the anchors are checked too (Damion runs it; [prod work uses shell variables](../../engineering.md)). Expected: "Known exception, row 4", then "Chain OK", then the anchors matching.

### How the review is done (8.1a)

- Chapter by chapter, reading the code for each requirement, not the docs. A requirement passes only when the evidence shows it.
- When a requirement doesn't fit Kerb's stack (for example, one about a feature Kerb doesn't have), it's `not-applicable` with the reason. Not-applicable is never used for something Kerb has but hasn't checked.
- Anything that fails is recorded as `fail` with a finding, not fixed in 8.1a. Exception: a critical finding (exploitable now on prod) is fixed at once as a hotfix and recorded as found and fixed.
- 8.1a merges with `fail` results allowed; a test that allows `fail` is switched off in 8.1b.

### Fixes (8.1b)

- **Critical and high** findings are fixed. **Medium** are fixed unless Damion accepts the risk. **Low** may be accepted. Damion approves every accepted risk, because the page shows it.
- Each fix has a test that would have caught it, and the finding moves to `fixed` with the PR.
- When 8.1b closes, no result is `fail`, and a unit test enforces it.
- If the findings are many, 8.1b splits by area (auth, supply chain, Kerbie, and so on), each its own PR.

### The page (8.1c)

- **Route:** `/security`, public, linked from the site footer. Plain content only, so it can use `publicCacheHeaders()` (engineering.md §9).
- **What it says, top to bottom:**
  1. Who and what: Kerb is a portfolio build by Opsed Solutions; this is how it was secured, checked against OWASP ASVS 5.0 (Level 2 plus named Level 3 items), the Top 10:2025 and the LLM Top 10; reviewed by the builder (a self-assessment, not an independent audit); the date and the commit reviewed.
  2. The numbers: requirements in scope, passed, fixed in review, accepted risks, not applicable, left out (Level 3).
  3. The Top 10:2025, each risk with how Kerb handles it and links into the requirements.
  4. Kerbie and the LLM Top 10.
  5. Every requirement by chapter, with its result, note and evidence links.
  6. Findings: fixed and accepted, with reasons.
  7. Incidents: audit row 4.
  8. The automated checks and where they run.
  9. Method and limits, the ASVS licence credit, and how to contact Opsed.
- **Look:** designed at the start of 8.1c, in Kerb's design system, using the Figma workflow other pages used. Not decided here.
- A test checks the page renders every in-scope requirement and that the numbers match the data.

## Tests

| Layer | What | Slice |
|---|---|---|
| Unit | Every result id is in the vendored catalogue; every in-scope id has exactly one result; every evidence path exists and contains its text; every `fixed`/`accepted` result names a finding that exists | 8.1a |
| Unit | No result is `fail` | 8.1b |
| E2E | CSP listener on every test; live headers on staging and production; customer-to-customer access refused | 8.1a |
| Scan | ZAP baseline on staging (CI), ZAP full locally (saved), CodeQL, secret scan of history, SBOM, Observatory grade | 8.1a |
| Eval | Kerbie prompt-injection and tool-scoping cases pass with the mock model | 8.1a |
| Manual | Rotation dry run on dev; prod `audit:verify` with anchors | 8.1a |
| Unit + E2E | Each fix has a test | 8.1b |
| E2E + axe | `/security` renders, numbers match the data, links resolve, no serious axe violations | 8.1c |

## Plan updates in the 8.1a PR

- [phase.md](phase.md): row 8.1 becomes 8.1a, 8.1b and 8.1c; the Security test row points at this file.
- [build-plan.md](../../build-plan.md): 8.1 becomes three boxes (the slice count goes from 92 to 94).
- [engineering.md §9](../../engineering.md#9-security): "Pre-launch review (8.1)" points at this file.

## After merge (Damion)

- 8.1a: run prod `audit:verify` with prod's R2 settings in the shell; turn on CodeQL and any repo settings 8.1a needs (GitHub UI); decide #189 and #190.
- 8.1b: approve each accepted risk.
- 8.1c: approve the page's design before it's built.

## Left to the builder

- File names and the exact shape of the types, within the fields above.
- Which secret scanner (gitleaks or TruffleHog) and SBOM tool.
- The order chapters are reviewed in, and how the work is split across sessions.
- The ZAP rules file contents.
- Which Level 3 requirements are in, within the rule "fits a site that takes payments and holds personal data", each with its `why`.
