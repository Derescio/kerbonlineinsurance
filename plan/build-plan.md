# Kerb: build plan

Tick a slice when its PR is merged into `staging`. When a phase's last slice lands, release `staging → main` and tag it. See [engineering.md](engineering.md).

## 1. Setup · `s1-setup` · [phase](phases/01-setup/phase.md)

- [x] 1.1 **Vite+ check**: `vp` on PATH, tour of the commands
- [x] 1.2 **Scaffold TanStack Start**: `vp create`, strip the demo
- [x] 1.3 **Conventions**: folders, aliases, env handling, pre-commit hook, cache helper, `vp check` clean
- [x] 1.4 **CI pipeline**: GitHub Actions (`setup-vp`, check/test/build, caching), Dependabot, `pnpm audit`, secret scanning
- [x] 1.5 **Deploy environments**: Vercel production (`main`), staging (`staging`), PR previews; London region; protection, spend limit, firewall (incl. server-function path); security headers; streaming test
- [x] 1.6 **Git workflow + first release**: `staging` branch, branch protection, PR template, release PR → tag `s1-setup`

## 2. Design system · `s2-design-system` · [phase](phases/02-design-system/phase.md)

- [x] 2.1 **Tokens and fonts**
- [x] 2.2 **Display and action components** → TSX
- [x] 2.3 **Form components** → TSX
- [x] 2.4a **Feedback components** → TSX (Alert, Dialog on native `<dialog>`, Toast + Toaster, Tooltip)
- [x] 2.4b **Navigation and insurance components** → TSX (Tabs, Stepper, CoverageOption + CoverageGroup, Timeline)
- [x] 2.5 **`/system` page**

## 3. Landing · `s3-landing` · [phase](phases/03-landing/phase.md)

- [x] 3.1 **Site chrome**: header and footer, plus a "Kerb is a demo" banner and footer line
- [x] 3.2 **Split hero**, with a "Retrieve my quote" link
- [x] 3.3 **Landing parts**: insurance types accordion, steps, trust stats (clearly illustrative, no fake review or FCA numbers), excess callout, quick actions
- [x] 3.4 **Responsive pass** against Figma
- [x] 3.5 **PostHog + first experiment**: wizard install, then `/ingest` proxy, lazy load (US region kept); hero-CTA A/B test
- [x] 3.6 **Consent banner**: PostHog cookieless until accepted, cookie choice bar, footer "Cookie settings"

## 4. Data and auth · `s4-data-auth` · [phase](phases/04-data-auth/phase.md)

- [x] 4.1 **Neon + Drizzle setup**: London, `prod` + `dev` branches, migration scripts, migrate in the Vercel build (staging/prod), CI drift check; unit/integration test split with a Postgres test DB in CI
- [x] 4.2 **Schema + first migration**: multi-product (car, home, business), bundles, auth tables, underwriting outcomes and rating versions, audit log; data-ready (tombstones, factor rows, funnel events, data contract test); integrity constraints, money in pence, `version` columns
- [x] 4.3 **Auth screens designed in Figma**: incl. Google button and 2FA screens
- [x] 4.4 **Better Auth**: sign up (with a demo notice, Turnstile), email + password (breached-password check), Google sign-in, soft email verification (banner, not a blocker), sessions, rate limits, security events
- [x] 4.4b **Hard email verification**: confirm before logging in, 6-hour links, no account enumeration on sign-up
- [x] 4.5 **Authorization layer**: permissions instead of role names, several roles per staff member, server middleware, scoped customer and staff reads, conflict-of-interest rule, make-admin script, permission suite
- [x] 4.5b **Audit integrity and database security**: HMAC-chained `audit()` and `verifyAuditChain()` with versioned keys, `claim.viewed` / `referral.viewed` / `staff.added`, non-owner app role `kerb_app`, `db:check-app-role` (merged as #56)
- [x] 4.5c **Safe write tools**: `withTx`, `withIdempotency`, shared `limit()` rate limiter, validation-error contract, `defineWrite`, form helpers (merged as #58)
- [x] 4.6 **2FA**: optional for customers, required for staff; the Google challenge, fresh-session checks, sign out everywhere, a typed list of audit actions (merged as #59)
- [x] 4.7 **Privacy page + account closure**: `/privacy` and `/cookies`; immediate delete for an account with nothing on file; a 30-day closure (daily cron, held while a claim is open) that keeps insurance records and audit history (merged as #61)
- [x] 4.8 **Reference data**: vehicle catalogue (43 UK models, make → model → year → variant) and rating tables v1 for car, home and business, calibrated to 2026 market prices, loaded on every deploy (merged as #65)
- [x] 4.9 **Seed script** (synthetic, idempotent, all three products and bundles; 12 months backdated; every data-contract table filled)
- [x] 4.10 **Upload foundation**: R2 buckets `kerb-dev`/`kerb-prod`, `files` table, direct-to-R2 signed uploads, image resize + EXIF strip, cleanup cron
- [x] 4.11 **Background jobs**: `jobs` table (outbox), `waitUntil` runner, 6-hourly Cron retries with backoff, one daily cron (dead-job view moves to Phase 6); emails and upload cleanup move onto it; anchors the audit chain's latest hash in R2 daily

## 5. Quote · `s5-quote` · [phase](phases/05-quote/phase.md)

- [x] 5.1 **Quote start + flow shell + Stepper**: `/quote` takes `?postcode` and `?type`, asks for whichever is missing; car and home continue, other types show "coming soon"
- [x] 5.2 **Vehicle step**: make → model → year → variant picker, faked plate lookup
- [x] 5.3 **Driving habits + driver steps**: about you, licence and driving, claims, named drivers; occupation list from the active car rating version
- [x] 5.4 **Rating engine** `priceQuote()`: table-driven, versioned, all three products + bundle discount, with tests
- [x] 5.4b **Journey revamp**: the car journey in the Revamp frames, journey header and footer, details tabs, Your car card, pay annually or monthly, named-driver review
- [x] 5.5 **Cover options + summary**: cover comparison table, voluntary excess, extras, price breakdown with the APR, add-home offer, referred and declined screens
- [x] 5.6 **Pay → policy saved** (sign-in gate keeps the quote); "Retrieve my quote" lists a signed-in user's saved quotes; quote → policy Playwright journey
- [x] 5.6b **Pay with Stripe**: Stripe's embedded Checkout in test mode in place of the demo card; paying in full or monthly by subscription; a webhook that marks each payment, warns about a failed one, lapses and resumes cover and cancels it after 30 days unpaid; billing link on the account; Stripe buy-journey Playwright test
- [x] 5.7 **Home steps**: about you → property → contents and security → past claims, then the shared cover, summary and pay; every answer stored (`prior_claims`); home quote → policy Playwright journey
- [x] 5.7b **Car + home bundle**: add home to a car quote, screens 21, 22 and 04, one Stripe checkout for both policies
- [x] 5.7c **Store car's unsaved answers, and employment for home**: incidents as `prior_claims` rows, licence type, employment status and relationship on `drivers`; home asks employment status and occupation, priced by a home rating v2, and shared across a bundle

## 6. Account and claims · `s6-account-claims` · [phase](phases/06-account-claims/phase.md)

- [x] 6.1 **Dashboard**: the account shell and Overview, and the public header shows "My account" when signed in
- [x] 6.1b **Add another product later**: "Add home / Add car insurance" for products the customer doesn't hold, with 8% off the new policy while they hold another
- [x] 6.1c **Existing customers quoting again**: no cover sold twice (refused at save, checkout and purchase), clearer saved-quote cards, a way back into a quote with details prefilled, and a plainer referred screen
- [x] 6.2 **Policy detail**, with downloadable documents (certificate of insurance, policy schedule)
- [x] 6.3 **Account settings**: personal details and mobile, 2FA on/off, sign out everywhere, recent activity
- [x] 6.3b **Policy changes**: car address, add or remove a driver, cover and excess; re-priced with the difference settled in Stripe; `policy_versions` history
- [x] 6.3c **Change car + home policy changes**: Change car by demo plate or from the catalogue; a home's cover, contents and security; re-priced and settled like 6.3b; snapshot v2
- [x] 6.3d **Cancel policy**: cooling-off and pro-rata refunds
- [x] 6.3e **Renewal**: next year priced 30 days out, Review renewal, auto-renew
- [x] 6.4 **Claims overview + incident step**
- [x] 6.5 **Damage + review + submit**: damage photos and claim documents (PDF)
- [x] 6.6 **Claim tracker** (shows `claim_events` written by staff in 6.10), settlement card, messages, notification bell
- [x] 6.7 **Reviews: write**: review UI designed in Figma; uses the `reviews` table from 4.2; up to 3 photos; "Leave a review" card on the dashboard for policyholders
- [x] 6.7b **Review title ideas**: chips under the title, matched to the stars and tags, that fill it with a tap
- [x] 6.8 **Admin console and review moderation**: the console layout + review moderation queue (approve / reject)
- [x] 6.8b **Admin users**: `/admin/users` role assignment (claims handler, admin; data uploader joins in 6.12) and staff deactivation (audited)
- [x] 6.8c **Audit viewer**: `/admin/audit` viewer with chain check
- [x] 6.9 **Reviews: public**: `/reviews` page (average, filters) + latest reviews in the landing trust section; `/media/r/:fileId` photo route
- [x] 6.10 **Staff claims console**: designed in Figma first; `/staff/claims` queue + claim detail (photos, documents, notes); status changes write `claim_events`; staff views of claims and files audited; claim → approval Playwright journey
- [x] 6.11 **Staff referral queue**: designed in Figma first; `/staff/referrals` for quote items the eligibility rules referred; approve (with optional loading) or decline, audited; referral → approval → purchase Playwright journey
- [x] 6.11b **Referred policy changes**: split from 6.11; a referred policy change waits in the referral queue, the handler approves (with optional loading) or declines, and the customer confirms and pays
- [x] 6.12 **Staff spreadsheet imports**: `data_uploader` role, `/staff/imports`, CSV or `.xlsx` (one sheet per dataset: marketing spend, comparison-site fees, email campaigns) checked on upload, withdraw and supersede
- [x] 6.13 **Import endpoint for ADF**: read-only paged JSON API with a pipeline key; ADF hooks up in 9.3
- [x] 6.14 **Acquisition channel and matching marketing files**: every quote records its channel and campaign (seeded for synthetic quotes); a script writes spend files that agree with `dev`'s quotes

## 7. Kerbie · `s7-kerbie` · [phase](phases/07-kerbie/phase.md)

- [x] 7.1 **Kerbie UI designed in Figma**: bottom-right launcher, glyph avatar (no mascot), says it's an AI, hands off to "contact us"
- [x] 7.2 **Chat route + panel, guest mode**
- [x] 7.3 **Usage logging, quota and spend caps** (no stored conversations)
- [x] 7.4 **Read tools** for signed-in users (including `getMyDocuments`), plus `getReviewSummary` for everyone
- [x] 7.4b **Topic labels**: a cheap model labels each question from a fixed list after the reply (no text stored), for Phase 9's promotions view
- [x] 7.5 **Action tools + confirm cards + audit**
- [x] 7.6 **Model comparison per task** → defaults chosen
- [x] ~~7.7 **Review auto-check**: AI screens new reviews and their photos; clean ones publish, flagged or uncertain ones go to the queue~~ dropped (Damion, 21 Dec 2026)
- [x] ~~7.8 **Photos to Kerbie**: attach button, AI vision, "start a claim with this photo" action, eval cases~~ dropped (Damion, 21 Dec 2026)

## 8. Launch · `s8-launch` · [phase](phases/08-launch/phase.md)

- [x] 8.1a **Security review** ([spec](phases/08-launch/01-security-review.md)): OWASP ASVS 5.0.0 and the LLM Top 10, every result with evidence; scanners in CI; 33 findings recorded
- [ ] 8.1b **Security fixes**: each finding fixed with a test, or accepted with its reason
- [ ] 8.1c **The `/security` page**: public, read from the results data
- [ ] 8.2 **Backups, restore drill and runbook**: nightly `pg_dump` to the `kerb-backups` R2 bucket (14 days), restore drill into a Neon branch, `plan/runbook.md`
- [ ] 8.3 **Launch readiness**: check current service limits, upgrade where needed, spend caps and alerts everywhere, load test (decides on Redis)
- [ ] 8.4 **Meta, OG image, favicon** (favicon already added in 1.3; maybe an SVG version)
- [ ] 8.5 **Website video script + shot list**
- [ ] 8.6 **Accessibility pass**
- [ ] 8.7 **Error, empty and loading states**
- [ ] 8.8 **Performance budgets in CI**: Lighthouse CI on previews, Speed Insights on production
- [ ] 8.9 **Final deploy + link in the UI/UX video description**

## 9. Data platform · `s9-data` · [phase](phases/09-data/phase.md)

Placeholder (added 2 Nov 2026); specced when the phase starts. Feeds the data video.

- [ ] 9.1 **`analytics` views + read-only pipeline role** (from the data contract)
- [ ] 9.2 **Azure foundation**: ADLS Gen2, Key Vault, budget alerts, infrastructure as code
- [ ] 9.3 **Ingestion**: incremental watermark copies + `deleted_rows` into bronze
- [ ] 9.4 **Databricks + Unity Catalog**: bronze → silver, deletes applied
- [ ] 9.5 **Gold models**: funnel, conversion, pricing factors, underwriting, claims, reviews
- [ ] 9.6 **PostHog events joined**
- [ ] 9.7 **Data quality + erasure test**
- [ ] 9.8 **Dashboards** for the data video

## Later (not scheduled)

- [ ] **More quote journeys**: business (tables, rating and seed data already exist from 4.2, 4.8 and 4.9), then condo, tenant, landlord and pet (each needs a detail table, rating factors and seed data). Until then, `/quote` shows them as "coming soon" (decided 31 Oct 2026).
