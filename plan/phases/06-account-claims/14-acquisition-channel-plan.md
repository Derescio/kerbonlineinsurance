# 6.14 Acquisition channel and matching marketing files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every quote stores the channel, platform and campaign its visit came from. The seed gives `dev`'s quotes believable channels and conversion. `vp run marketing:files` writes spend, comparison-site and email files that agree with those quotes and pass 6.12's checks.

**Architecture:**
- **Pure (`src/features/quote/acquisition.ts`):** `sortVisit` and the zod schema, shared by the browser, the server and the tests.
- **Browser (`src/features/quote/visit.ts`):** sorts the visit once in `src/client.tsx` before hydrating.
- **Data:** migration 0040 adds three `quotes` columns. Quote start puts them on `quote.started`, the three saves (and the sign-up hook) put them on the quote, and renewals copy them.
- **Seed:** a channel per quote from its own fork; conversion multiplied by channel.
- **Files:** pure generation in `scripts/marketing/`, fed either from a seed plan (tests) or from `dev` (the script).

**Tech Stack:** TanStack Start, Drizzle + Postgres, zod, exceljs, Vitest (`vp test`: projects `unit`, `integration`, `component`), Playwright.

**Spec:** [14-acquisition-channel.md](14-acquisition-channel.md).

## Global Constraints

- **Channels** are `ACQUISITION_CHANNELS`. **Platforms** are `PLATFORMS_BY_CHANNEL[channel]` or `other`, and only on `paid_search`, `paid_social` and `affiliate`. **Campaign** is null or matches `^[a-z0-9][a-z0-9_-]{0,63}$`; a `comparison_site` campaign is one of `COMPARISON_SITES`; `organic` and `direct` have no campaign.
- **Privacy:** the raw URL, query string, referrer and click ids are never stored, sent to the server or logged. The browser sends only the sorted `{ channel, platform, campaign }`. No cookie, sessionStorage, localStorage or journey field holds it.
- **Missing vs invalid** (the plan's call: a tab loaded before the release won't send it): a missing `acquisition` is saved as `direct`; a present but invalid one is refused.
- **Seed window:** 1 Nov 2025 to 31 Oct 2026. **File weeks:** Monday 3 Nov 2025 to Monday 26 Oct 2026, UTC.
- **Targets and mixes:** the spec's decision 14 to 16 and 20 to 23 tables, copied into config objects verbatim.
- **Project rules:**
  - Only `src/server/data/` touches tables.
  - Stage files by name.
  - Every commit ends with both trailers:
    - `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
    - `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
  - Don't run component tests, browser tests or the build while `vp dev` is up.
  - Before E2E, check port 3000 and use your own server's port.

## Review Focus

1. **A visitor lands straight on `/quote/car?utm_source=google&utm_medium=cpc`.** `quote.started` must already carry `paid_search`; the shell's effect runs before any root effect. Pinned in Task 1 (`visitAcquisition returns what captureVisit sorted, and re-capturing is a no-op`) and in Task 7's E2E, which lands on the quote page itself.
2. **A tab opened before the release saves a quote** with no `acquisition`. Expect it to save as `direct`, not fail. Pinned in Task 4 (`a save without acquisition stores direct`).
3. **A UTM with odd case and spaces** (`utm_source=Google%20&utm_medium=CPC`, `utm_campaign=Summer Sale`). Expect `paid_search` / `google` / campaign null. Pinned in Task 1 (`trims and lowercases, and drops a campaign with a space`).
4. **A referrer of `https://www.google.co.uk/` with `utm_medium=banner`** (unknown medium). Expect `organic` from the referrer. Pinned in Task 1 (`an unknown medium falls back to the referrer`).
5. **Re-running `marketing:files` after an E2E run on `dev`.** Expect byte-identical CSVs, because E2E quotes are dated outside the window. Pinned in Task 6 (`ignores quotes outside the seed window`).

---

### Task 1: The sorter, the schema and capturing a visit

**Files:**
- Create: `src/features/quote/acquisition.ts`, `src/features/quote/acquisition.test.ts`, `src/features/quote/visit.ts`, `src/features/quote/visit.test.ts`
- Modify: `src/client.tsx` (call `captureVisit()` after the zod import, before `hydrateRoot`)

**Interfaces:**
- Produces, in `acquisition.ts`:
  - `type Acquisition = { channel: AcquisitionChannel; platform: AdPlatform | null; campaign: string | null }`
  - `const DIRECT: Acquisition`
  - `const COMPARISON_SITE_HOSTS: Readonly<Record<ComparisonSite, string>>` (`comparethemarket.com`, …)
  - `sortVisit(input: { search: string; referrer: string; ownHost: string }): Acquisition`. `search` is `location.search`; `referrer` is `document.referrer` (may be `""`).
  - `acquisitionInput: z.ZodType<Acquisition>`: a strict object plus a `superRefine` with the same rules as the database checks.
- Produces, in `visit.ts`:
  - `captureVisit(env?: { search: string; referrer: string; ownHost: string }): void`. It defaults to `window`; does nothing on the server; only the first call counts.
  - `visitAcquisition(): Acquisition`. Returns `DIRECT` if nothing was captured.
  - `resetVisitForTests(): void`

- [ ] **Step 1: Write the failing tests in `acquisition.test.ts`.** One `it` per spec rule, each asserting the full object:
  - `a comparison site source wins whatever the medium` (`utm_source=ctm&utm_medium=cpc` → `{ comparison_site, null, "comparethemarket" }`).
  - `each known medium maps to its channel`: table-driven over every medium alias in decision 2.ii.
  - `a comparison medium takes the site from the referrer, then the source, else falls through` (`utm_medium=pcw` + referrer `https://www.gocompare.com/x` → gocompare; neither → referrer rule).
  - `click ids mark paid traffic without UTMs` (`gclid`, `gbraid`, `wbraid` → google; `msclkid` → bing; `ttclid` → paid_social/tiktok; `fbclid` alone with no referrer → direct).
  - `an unknown medium falls back to the referrer` (`utm_medium=banner`, referrer `https://www.google.co.uk/` → organic).
  - `referrer hosts`: subdomains of the comparison sites; google.*, bing, duckduckgo, yahoo, ecosia; t.co and the social list → organic; `https://blog.example.org/` → organic.
  - `own host or no referrer is direct`, and `no source but true direct lands on direct` (every non-empty case above ≠ direct).
  - `platform aliases, and other for an unknown paid source` (`utm_source=fb&utm_medium=paid_social` → meta; `utm_source=reddit&utm_medium=paid_social` → other; organic → null).
  - `trims and lowercases, and drops a campaign with a space` (Review Focus 3).
  - `a comparison site's campaign is always its key` (`utm_campaign=spring` ignored).
  - `acquisitionInput refuses what the database would`: unknown channel; a platform on organic; meta on paid_search; a non-slug campaign; a campaign on direct; `comparison_site` with campaign `acme`; `comparison_site` with null campaign.
- [ ] **Step 2: Write the failing tests in `visit.test.ts`**: `visitAcquisition returns what captureVisit sorted, and re-capturing is a no-op`; `before any capture it is DIRECT`.
- [ ] **Step 3:** `vp test src/features/quote/acquisition.test.ts src/features/quote/visit.test.ts` → FAIL (module not found).
- [ ] **Step 4: Implement both modules and wire `src/client.tsx`.** Parse the referrer with `new URL()` in a try, so an unparsable referrer counts as none. The host lists are module constants in `acquisition.ts`.
- [ ] **Step 5:** same command → PASS.
- [ ] **Step 6: Commit** `feat(quote): sort each visit into an acquisition channel, platform and campaign, held in memory`.

### Task 2: Migration 0040, the checks and the data contract

**Files:**
- Modify: `src/server/db/schema/quotes.ts`, `src/server/db/data-contract.ts`, `src/server/db/constraints.int.test.ts`
- Create: `drizzle/0040_quote_acquisition.sql` (generated, then edited)

**Interfaces:**
- Produces columns `acquisitionChannel text not null`, `acquisitionPlatform text`, `acquisitionCampaign text`, with check constraints:
  - `quotes_acquisition_channel_check`: `oneOf(ACQUISITION_CHANNELS)`
  - `quotes_acquisition_platform_check`: null when the channel isn't paid; otherwise in that channel's list or `other`
  - `quotes_acquisition_campaign_check`: slug or null, null for organic and direct, one of `COMPARISON_SITES` (and not null) for `comparison_site`
- The checks are built from the constants with `sql`, not hand-typed lists.

- [ ] **Step 1: Write the failing tests in `constraints.int.test.ts`:**
  - `a quote needs a known acquisition channel`
  - `a quote's platform must belong to its paid channel` (meta on paid_social ok; meta on paid_search refused; google on organic refused; other on affiliate ok)
  - `a quote's campaign is a slug, a comparison site's is its key, and organic or direct have none`
- [ ] **Step 2:** `vp test src/server/db/constraints.int.test.ts` → FAIL.
- [ ] **Step 3: Schema, then `vp run db:generate`, then edit the SQL** so the columns are added nullable, existing rows are set to `direct`, then `set not null` and the checks go on. Add the three columns to `quotes`' `keep(...)` in the data contract.
- [ ] **Step 4:** `vp test src/server/db` → PASS (the contract test covers every column). Fix every existing integration fixture that inserts `quotes` directly by giving it `acquisitionChannel: "direct"`. Find them with `vp test --project integration`, which must pass.
- [ ] **Step 5: Commit** `feat(db): quotes record their acquisition channel, platform and campaign (0040)`.

### Task 3: Quote start carries the channel

**Files:**
- Modify: `src/server/quote/start.ts`, `src/server/data/event-rows.ts`, `src/features/quote/JourneyShell.tsx`, `src/server/quote/start.int.test.ts`

**Interfaces:**
- Consumes: `acquisitionInput`, `DIRECT`, `visitAcquisition()` (Task 1).
- Produces:
  - `startQuoteInput` gains `acquisition: acquisitionInput.optional()`, defaulting to `DIRECT`.
  - `insertQuoteStarted(row: { …; acquisition: Acquisition })` writes properties `{ product, district, channel, platform, campaign }`.

- [ ] **Step 1: Write the failing tests in `start.int.test.ts`:**
  - `stores the channel on quote.started` (paid_social/meta/`car-young-drivers` → properties equal exactly `{ product, district, channel, platform, campaign }`)
  - `a start without acquisition is direct`
  - `refuses a channel outside the list and writes nothing` (`recorded: false`, no row)
  - `stores no URL or referrer` (serialised properties contain no `http`, `utm_` or `gclid`)
- [ ] **Step 2:** `vp test src/server/quote/start.int.test.ts` → FAIL.
- [ ] **Step 3:** Implement; `JourneyShell` sends `acquisition: visitAcquisition()`.
- [ ] **Step 4:** same command → PASS; `vp test --project component src/features/quote` → PASS.
- [ ] **Step 5: Commit** `feat(quote): quote.started records the visit's channel`.

### Task 4: The saves, the sign-up hook and renewals store it

**Files:**
- Modify:
  - `src/server/data/save-quote.ts` (`SaveQuoteInput.acquisition: Acquisition`, required)
  - `src/server/data/quote-rows.ts` (the quote row's three columns)
  - `src/server/quote/save.ts` (`saveExtras.acquisition`; `saveCarQuoteFor`, `saveHomeQuoteFor` and `saveBundleQuoteFor` pass it on, `DIRECT` when absent)
  - `src/features/quote/server.ts` and every client caller of the three server fns (BuyGate and any other): send `acquisition: visitAcquisition()`
  - `src/features/auth/SignUpForm.tsx` (the `quote` body gains `acquisition`)
  - `src/server/auth/auth.ts` (parse `quote.acquisition` with `acquisitionInput`: missing → `DIRECT`; invalid → the save is skipped and logged like the hook's other errors)
  - `src/server/renewals/offer.ts` (copy from `first.quote`; add the three fields to whatever loads `StoredPolicy.quote`)
  - `seed`'s `SeedPlan` row type compiles: in Task 5 the seed fills these columns; for now `b.quote()` sets `acquisitionChannel: "direct"` so typecheck passes
- Test: `src/server/quote/save.int.test.ts` (or the existing save tests' file), `src/server/renewals/offer.int.test.ts`, `src/server/auth/*.int.test.ts` (the sign-up quote test)

**Interfaces:**
- Consumes: `Acquisition`, `acquisitionInput`, `DIRECT` (Task 1); the columns (Task 2).
- Produces: every `quotes` row written by the app carries an acquisition.

- [ ] **Step 1: Write the failing tests:**
  - `each save stores the visit's acquisition` (car, home, bundle)
  - `a save without acquisition stores direct` (Review Focus 2)
  - `a save with an invalid acquisition is refused` (the write's bad-input error, no quote row)
  - `a gate reuse keeps the first quote's channel` (save with paid_search, then save again with `reuseQuoteId` and email → still paid_search)
  - `a sign-up quote stores its acquisition`
  - `a renewal quote copies the renewed policy's acquisition` (in `offer.int.test.ts`: the bought quote is affiliate/awin/`cashback-car`, so the renewal quote matches)
- [ ] **Step 2:** run those files → FAIL.
- [ ] **Step 3:** Implement as listed. Typecheck (`vp check`) finds every `saveQuote` caller.
- [ ] **Step 4:** `vp test --project integration` → PASS; `vp test --project component src/features/quote src/features/auth` → PASS.
- [ ] **Step 5: Commit** `feat(quote): saved, signed-up and renewal quotes keep the visit's channel`.
- [ ] **Checkpoint review (Sonnet):** Tasks 1–4. This touches the shipped quote, sign-up and renewal code.

### Task 5: The seed's channels and conversion

**Files:**
- Create: `scripts/seed/acquisition.ts` (the config: decision 14's mix, the site split, decision 15's multipliers, decision 16's campaigns; `drawAcquisition(rng, product: "car" | "home" | "business", existing: boolean): Acquisition`)
- Modify:
  - `scripts/seed/builders.ts`: `quote(rng, customer, at, specs, acquisition: Acquisition)` writes the three columns and `quote.started` properties `{ product, district, channel, platform, campaign }`. `product` is the first item's, `car` for a draft with no specs; `district` is the postcode's outward code.
  - `scripts/seed/crowd.ts`: a `root.fork(\`channel:${i}\`)` per customer, passed down; the first quote is new, later ones existing; `journey()` multiplies `buyChance` by `CONVERSION[channel]`, capped at 0.9.
  - `scripts/seed/cast.ts`: cast quotes are `DIRECT`.
  - `scripts/seed/generate.test.ts`
- Remove Task 4's temporary `direct` default from `b.quote()`.

**Interfaces:**
- Produces: `CHANNEL_MIX`, `SITE_SPLIT`, `CONVERSION`, `CAMPAIGNS: readonly { channel; platform: AdPlatform | null; campaign: string; product: Product | null }[]`, exported for Task 6's targets.

- [ ] **Step 1: Write the failing tests in `generate.test.ts`:**
  - `every quote has an acquisition the database accepts` (each row passes `acquisitionInput`)
  - `channel shares land near the config` (a 2000-customer plan, built once in a `beforeAll`: new car quotes are comparison_site 55 ± 5, email 0; existing quotes are email 45 ± 5)
  - `comparison sites convert least and email or direct best` (bought ÷ priced by channel)
  - `quote.started carries the quote's acquisition`
  - The existing `is deterministic` test keeps passing.
- [ ] **Step 2:** `vp test scripts/seed/generate.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `vp test scripts/seed` → PASS; `vp test scripts/seed/write.int.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(seed): every synthetic quote has a channel, with shares and conversion by channel and product`.

### Task 6: Generating the marketing files

**Files:**
- Create:
  - `scripts/marketing/targets.ts` (`MARKETING_SEED`, decision 20's ranges in pence, decisions 21 to 23's rates; `FIRST_WEEK = "2025-11-03"`, `LAST_WEEK = "2026-10-26"`)
  - `scripts/marketing/facts.ts` (`MarketingFacts`, `factsFromPlan(plan: SeedPlan): MarketingFacts`)
  - `scripts/marketing/generate.ts` (`buildMarketingRows`)
  - `scripts/marketing/write.ts` (`marketingFiles`)
  - `scripts/marketing/generate.test.ts`

**Interfaces:**
- Consumes: `CAMPAIGNS`, `CONVERSION` (Task 5); `Rng` (`scripts/seed/random.ts`); `DATASETS`, `RowData` (`src/server/imports/datasets.ts`); `readWorkbook`, `readCsv` (`parse.ts`) and `checkFile` (`check.ts`) in tests only.
- Produces:
  - `interface MarketingFacts { quotes: { id; createdAt: Date; acquisition: Acquisition; products: Product[] }[]; policies: { quoteId; customerId; product; createdAt: Date; startsOn: string; endsOn: string; cancelledOn: string | null }[] }`
  - `buildMarketingRows(facts: MarketingFacts): Record<ImportDataset, RowData[]>`, sorted by date column then key columns. Ignores quotes outside the seed window.
  - `marketingFiles(rows): Promise<{ path: string; bytes: Uint8Array }[]>`. Paths are `kerb-marketing-YYYY-MM.xlsx` and `csv/<dataset>-YYYY-MM.csv`. Sheets are named by dataset key with the header row in registry order. The workbook's `created`/`modified` are fixed to the first of its month; `\r\n` line ends as `csvTemplate`.

- [ ] **Step 1: Write the failing tests in `generate.test.ts`** (on `factsFromPlan(generateSeed(context(2000)))`, built once):
  - `the same facts give the same bytes` (two runs, every file equal)
  - `every file passes 6.12's checks`: each workbook through `readWorkbook` + `checkFile({ format: "xlsx", dataset: null, period })`, each CSV through `readCsv` + `checkFile({ format: "csv", dataset, period })` → `ok: true`
  - `each channel and product's cost per policy over the window is inside its range`
  - `clicks are never fewer than the week's quotes, and email clicks cover the quotes before the next send`
  - `comparison sites' reported sales differ from Kerb's in some weeks, by 1 to 3, and match in most` (between 5% and 25% of site-weeks differ)
  - `weeks run Monday 3 Nov 2025 to Monday 26 Oct 2026` (min and max `week`)
  - `ignores quotes outside the seed window` (Review Focus 5: add a quote dated 2026-12-10, output unchanged)
- [ ] **Step 2:** `vp test scripts/marketing` → FAIL.
- [ ] **Step 3:** Implement per decisions 19–25. Draw noise from `new Rng(MARKETING_SEED).fork(\`${week}:${key}\`)` so rows don't depend on iteration order.
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5: Commit** `feat(marketing): spend, comparison-site and email files worked back from the quotes`.
- [ ] **Checkpoint review (Sonnet):** Tasks 5–6. The numbers have to be believable and pass 6.12.

### Task 7: The script, the E2E, the privacy line and done-markers

**Files:**
- Create: `scripts/marketing-files.ts`; `src/server/data/marketing-facts.ts` (`readMarketingFacts(db): Promise<MarketingFacts>`, reading only quotes and policies in the window)
- Modify:
  - `package.json`: `"marketing:files": "node scripts/marketing-files.ts"`
  - `.gitignore`: `marketing-files/`
  - `src/features/legal/PrivacyNotice.tsx`: the spec's sentence, in the section on what a quote records
  - `src/features/legal/legal.browser.test.tsx`: asserts that sentence
  - `e2e/quote.spec.ts`: a test that `goto`s `/quote/car?…&utm_source=google&utm_medium=cpc&utm_campaign=car-generic-search` directly, completes the car journey, saves, and reads the quote's three columns through a new `e2e/db.ts` helper `quoteAcquisition(reference)`
  - spec Status → done; `phase.md` 6.14 row → done; `build-plan.md` 6.14 box ticked
- Test: `src/server/data/marketing-facts.int.test.ts`

**Interfaces:**
- Consumes: `MarketingFacts`, `buildMarketingRows`, `marketingFiles` (Task 6); the seed guard (`scripts/seed/guard.ts`) for the host check.

- [ ] **Step 1: Write the failing test:** `readMarketingFacts reads the window's quotes and policies, and nothing outside it`.
- [ ] **Step 2:** `vp test src/server/data/marketing-facts.int.test.ts` → FAIL.
- [ ] **Step 3: Implement.** The script:
  1. Checks the guard.
  2. Reads the facts.
  3. Writes under `marketing-files/`, deleting what was there.
  4. Prints file count and row counts per dataset.
  5. Refuses inside a Vercel build.
  6. Never prints the URL.
- [ ] **Step 4:** the int test → PASS. Run `vp run marketing:files` against `dev` (seeded but not yet rebuilt is fine: old quotes are `direct`, so it should write only the email and fee files it can). Then run it a second time and confirm `git diff --no-index` across the two outputs is empty.
- [ ] **Step 5: E2E locally** (no `vp dev` on 3000 from before; own port): `vp exec playwright test e2e/quote.spec.ts` → PASS. Then the browser project and `vp test` → PASS. Then `vp check` → clean.
- [ ] **Step 6: Commit** `feat(marketing): vp run marketing:files writes dev's matching files; privacy notice and done-markers`.
- [ ] **Final review (Sonnet), whole branch;** then the PR per `plan/git-workflow.md`, with the after-merge steps (rebuild `dev`, run the files, upload a month) in the body.
