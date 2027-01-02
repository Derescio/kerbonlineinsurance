# Phase 8: Launch

**Tag:** `s8-launch` · **Status:** todo

## Goal

Harden, then ship: security review, backups and a restore drill, launch readiness, sharing metadata, the website video script, accessibility, states and performance budgets, and last the final deploy.

## Payoff shot

The live link in the UI/UX video description, opened on a phone.

## Slices

Specced in full when this phase starts.

| # | Slice | Status |
|---|---|---|
| 8.1a | Security review ([spec](01-security-review.md)): every in-scope OWASP ASVS 5.0.0 requirement (Levels 1 and 2, plus chosen Level 3) and the LLM Top 10 recorded with evidence; scanners in CI (CodeQL, gitleaks, ZAP baseline on staging); CSP fixture on every E2E test; live headers check; customer-to-customer write suite; Kerbie injection cases; saved scans; rotation dry run; prod audit chain with anchors | done |
| 8.1b | Security fixes ([spec](01b-security-fixes.md), [plan](01b-security-fixes-plan.md)): each 8.1a finding fixed with a test, or accepted by Damion with its reason; five PRs by area | in progress (PR 1, logging and CI) |
| 8.1c | The `/security` page ([spec](01-security-review.md#the-page-81c)): public, Opsed talking to clients, read from the results data | todo |
| 8.2 | Backups, restore drill and runbook ([engineering.md §12](../../engineering.md#12-backups-and-recovery)): nightly GitHub Action `pg_dump` of `prod` into the `kerb-backups` R2 bucket (own token, 14-day lifecycle rule, loud failure); check Neon's restore window; restore drill into a new Neon branch with a preview pointed at it (time it); write `plan/runbook.md` (site down, bad data, leaked key, AI spend spike, abuse wave) | todo |
| 8.3 | Launch readiness: current limits for Vercel, Neon, Resend and AI checked; upgrades done where needed; spend caps and alerts on every service; load test of landing, quote and Kerbie; the result decides whether to add Redis. **From 4.5:** the load test also measures a signed-in page's database round trips (session lookup plus `resolveActor`, 3–4 indexed queries per request since 4.7 added the `account_closures` check); only if they show up, merge the session, actor and closure lookups into one query. Keep skipping the session cookie cache, so deactivation takes effect on the next request | todo |
| 8.4 | Meta, OG image, favicon | todo |
| 8.5 | Website video script + shot list (format of `video-script.md`), built around the tags | todo |
| 8.6 | Accessibility pass (including the chat panel) | todo |
| 8.7 | Error, empty and loading states | todo |
| 8.8 | Performance budgets: Lighthouse CI on preview deploys (mobile LCP < 2.5 s, CLS < 0.1, landing JS < 150 KB gzip); Vercel Speed Insights on production | todo |
| 8.9 | Final deploy + link added to the UI/UX video description | todo |

## Recording notes

- Script uses the tags `s1-setup` … `s8-launch` as chapter cut points.
- End screen teases the data video.

## Testing

Layers and tooling: [engineering.md §4](../../engineering.md#testing). This phase is mostly checks across the whole site rather than new features.

| Layer | What | Slice | Gate? |
|---|---|---|---|
| E2E | Each error, empty and loading state renders: forced 404 and 500, empty dashboard, no claims, no reviews, slow-network skeletons | 8.7 | yes |
| E2E (axe) | Every key page, including the open Kerbie panel: zero serious or critical violations | 8.6 | yes |
| Manual | Screen reader pass (NVDA) through the quote and claim flows; keyboard-only pass of the whole site | 8.6 | yes |
| E2E | Meta tags, OG image URL and favicon return 200 with the right content type | 8.4 | yes |
| Performance | Lighthouse CI budgets on previews (mobile LCP < 2.5 s, CLS < 0.1, landing JS < 150 KB gzip) | 8.8 | yes |
| Load | Landing, quote and Kerbie (mock model) under the expected spike: no errors or pauses | 8.3 | yes |
| Recovery | Restore drill: last night's export into a new Neon branch, a preview pointed at it, sign-in and data checked | 8.2 | yes |
| Security | The ASVS and LLM results pass their integrity tests; permission suite green, customer to customer included; headers check; no CSP violations on any E2E test; CodeQL, gitleaks and ZAP clean or triaged ([01-security-review.md](01-security-review.md)) | 8.1a–c | yes |
| E2E | Full suite (smoke, quote, claim, review, Kerbie guest) plus axe against production after the final deploy | 8.9 | yes |
| Manual | The live link opened on a real phone | 8.9 | yes |

## Exit criteria

- Lighthouse ≥ 95 accessibility on key pages.
- Full E2E and axe suite passes against production after the final deploy.
- Link live in the video description.
- Script delivered.
- Load test passes without errors or pauses; every paid service has a spend cap and alert.
- Last night's backup restored successfully in the drill; runbook written.
- Security review checklist complete.
- Tagged.
