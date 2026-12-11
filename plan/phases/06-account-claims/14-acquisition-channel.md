# 6.14 Acquisition channel and matching marketing files

**Status:** done (built 10 Dec 2026; E2E and `marketing:files` on `dev` once 0040 is there). Approved by Damion, 10 Dec 2026.
**Phase:** 06-account-claims

## Goal

Every quote records the channel its visit came from (comparison site, paid search, paid social, affiliate, email, organic, direct), and for paid channels the platform and campaign. The seed gives `dev`'s synthetic quotes channels whose shares and conversion rates differ believably. Then `vp run marketing:files` writes the spend, comparison-site and email files that agree with those quotes, ready to upload through 6.12.

**Why:** 9.5 shows cost per quote and per policy by channel and platform, and 9.7 reconciles comparison sites' reported sales against Kerb's own policies (added 23 Nov 2026). Today nothing records where a quote came from, and nothing feeds 6.12/6.13 but hand-made files.

**Why not leave it to PostHog** (asked by Damion, 10 Dec 2026; kept, "it can enrich the data"): PostHog sees real visits only, never the seed's thousands of synthetic quotes that 9.5's dashboards and the data video run on. It has no spend data at all. And cookieless visitors join PostHog only in daily totals (09-data, PostHog join), so it can't attribute a policy row by row. PostHog keeps its own UTM properties untouched; this slice adds nothing to it.

## Scope

- **In:** the pure channel sorter; capturing it once per visit in the browser; the three columns on `quotes` (migration 0040, backfill, checks, data contract); sending it with quote start (the `quote.started` event) and with all three saves; renewal quotes copying it; the seed's channel mix and conversion by channel; `scripts/marketing-files.ts`; unit, integration and E2E tests from [phase.md](phase.md)'s test table.
- **Out:** any UI showing the channel (staff or customer); sending the channel to PostHog; uploading the generated files (Damion does that through `/staff/imports`); 9.5's models; real ad-platform integrations; cookies or storage of any kind for attribution.
- **Anti-goals:** storing the raw URL, query string or referrer anywhere; a consent question; generated files that 6.12 rejects; files that change between two runs on the same `dev`.

## Approaches

- **Keep the slice as phase.md writes it** (chosen, Damion, 10 Dec 2026). *Trim it* (seed and files only, real visitors left to PostHog) was rejected: real quotes would carry no channel and 9.5 would need a second attribution route. *Drop it* was rejected: 9.5 loses cost per channel, the reason the slice exists, and 6.12/6.13 carry only hand-made data.
- **Where the browser keeps the channel: a module variable, set once when the client code starts** (my call). The phase plan rules out cookies and storage. It can't wait for the root route's effect: the journey shell's effect sends `quote.started`, and React runs child effects before the parent's, so a visitor landing straight on `/quote/car` would send it unsorted.
- **Renewal quotes copy the channel of the policy they renew** (my call; Damion didn't object, 10 Dec 2026). That gives 9.5 retention by acquisition channel, and 9.5 tells renewals apart by the item's renewed-policy link. *A `renewal` channel* was rejected: it isn't a way a customer arrives, and no marketing file would ever carry it. *Null for renewals* was rejected: it needs a conditional constraint and leaves renewals unattributed.

## What exists already

- **Closed sets** ([values.ts](../../../src/server/db/schema/values.ts), added by 6.12): `ACQUISITION_CHANNELS`, `PLATFORMS_BY_CHANNEL` (paid_search: google, bing; paid_social: meta, tiktok, linkedin, snapchat, pinterest, x; affiliate: awin, cj, impact), `AD_PLATFORMS` (those plus `other`), `COMPARISON_SITES` (comparethemarket, gocompare, moneysupermarket, confused).
- **6.12's datasets** ([datasets.ts](../../../src/server/imports/datasets.ts)): `marketing_spend` (week, channel, platform, campaign, spend_pence, impressions, clicks), `comparison_site_fees` (week, site, product, appearances, click_throughs, sales_reported, fee_pence), `email_campaigns` (send_date, campaign, product, sent, delivered, opened, clicked, unsubscribed, cost_pence). The campaign slug rule is `^[a-z0-9][a-z0-9_-]{0,63}$`. The parser is [parse.ts](../../../src/server/imports/parse.ts), and the template writers are in [templates.ts](../../../src/server/imports/templates.ts).
- **Quote start** ([start.ts](../../../src/server/quote/start.ts), [event-rows.ts](../../../src/server/data/event-rows.ts)): `quote.started` is an `events` row keyed by the browser's journey id, written from [JourneyShell.tsx](../../../src/features/quote/JourneyShell.tsx)'s effect, before any `quotes` row exists. Bad input writes nothing.
- **The quote row** is written by `saveQuote()` ([save-quote.ts](../../../src/server/data/save-quote.ts)), called from `saveCarQuoteFor`, `saveHomeQuoteFor` and `saveBundleQuoteFor` ([save.ts](../../../src/server/quote/save.ts)) and from the renewal offer ([offer.ts](../../../src/server/renewals/offer.ts)).
- **The journey** is in sessionStorage ([journey-store.ts](../../../src/features/quote/journey-store.ts)); the channel must stay out of it.
- **The seed** ([scripts/seed/](../../../scripts/seed/)): one fixed `SEED`, a fork per customer, 2000 crowd customers from 1 Nov 2025 to 31 Oct 2026, `b.quote()` writes the quote and its `quote.started` event, `journey()` buys with `buyChance` 0.25 (one item) or 0.4 (two). It writes no renewal quotes. The host guard is [guard.ts](../../../scripts/seed/guard.ts).
- **Data contract** ([data-contract.ts](../../../src/server/db/data-contract.ts)): `quotes` is `copied: true` with an explicit `keep(...)` column list.

## Decisions

### Sorting a visit

1. **`sortVisit(input)`** in `src/features/quote/acquisition.ts`: pure, shared by the browser and the tests. Input: the landing URL's query parameters, the referrer's host (or null), and the site's own host. Output: `{ channel, platform, campaign }`. Everything is compared lowercased and trimmed.
2. **The rules, in order.** The first one that matches wins:
   1. `utm_source` names a comparison site → `comparison_site`. Aliases: `ctm`, `compare-the-market` → comparethemarket; `money-supermarket`, `msm` → moneysupermarket; `confused-com` → confused.
   2. `utm_medium` is known: `cpc`, `ppc`, `paid_search`, `paidsearch`, `sem` → `paid_search`; `paid_social`, `paidsocial`, `social_paid`, `social-paid` → `paid_social`; `affiliate`, `affiliates`, `partner` → `affiliate`; `email`, `e-mail`, `newsletter` → `email`; `comparison`, `aggregator`, `pcw` → `comparison_site`, with the site from the referrer, else from `utm_source`; with neither it falls to the next rule.
   3. No usable UTM but an ad click id: `gclid`, `gbraid` or `wbraid` → `paid_search`/google; `msclkid` → `paid_search`/bing; `ttclid` → `paid_social`/tiktok. (`fbclid` is left out: Facebook adds it to unpaid links too.)
   4. The referrer's host (an unknown `utm_medium` falls back to here): a comparison site's domain (`comparethemarket.com`, `gocompare.com`, `moneysupermarket.com`, `confused.com`, with `www.` or any subdomain) → `comparison_site`; a search engine (google.*, bing.com, duckduckgo.com, yahoo.com, ecosia.org) or a social site (facebook.com, instagram.com, t.co, x.com, twitter.com, tiktok.com, linkedin.com, pinterest.*, reddit.com, snapchat.com) → `organic`; any other external host → `organic`.
   5. No referrer, or our own host → `direct`.
3. **Platform:** only for the three paid channels. It's `utm_source` (or the click id's platform) matched against `PLATFORMS_BY_CHANNEL[channel]`, with aliases `adwords`/`googleads` → google; `microsoft`/`microsoftads` → bing; `facebook`/`fb`/`instagram`/`ig` → meta; `twitter` → x; `commission_junction`/`commissionjunction` → cj. Anything else is `other`. Unpaid channels get null.
4. **Campaign:** for `comparison_site` it's always the site's key (so fees reconcile per site). For paid channels and email it's `utm_campaign`, lowercased and trimmed, kept only if it passes 6.12's slug rule, otherwise null. `organic` and `direct` get null.
5. **Capture once per visit.** `src/client.tsx` calls `captureVisit()` before hydrating: it reads `window.location.search`, `document.referrer` and `location.host`, sorts them and keeps the result in a module variable that `visitAcquisition()` returns. Client navigations never re-sort. A full reload is a new visit: its referrer is usually our own host, so it counts as `direct` (accepted in phase.md). Nothing is written to a cookie, storage, the journey or the URL.

### Storing it

6. **Migration 0040** adds to `quotes`: `acquisition_channel text not null default 'direct'`, `acquisition_platform text`, `acquisition_campaign text`. The default fills existing rows (previews and local E2E write quotes before it runs, as 0018 showed on staging), and keeps the app still live while a release migrates saving: `db:deploy` runs before the new code is live, and staging shares `dev`. Existing rows' `updated_at` doesn't move, so the pipeline sees their channel on its first full load (built: the plan's backfill was replaced by the default, final review, 11 Dec 2026). The checks: channel in `ACQUISITION_CHANNELS`; platform null unless the channel is paid, and then one of that channel's platforms or `other`; campaign null or a slug; a `comparison_site` campaign is one of `COMPARISON_SITES`.
7. **One zod schema** `acquisitionInput` (the same rules as the checks) sits next to `sortVisit`. A tampered value is refused: quote start writes nothing and returns `recorded: false` as it does today; a save fails with the usual bad-input error. A *missing* one counts as `direct` (plan's call): a tab loaded before the release can't send it, and its quote should still save.
8. **Quote start** sends `acquisition` with `product`, `district`, `journeyId` and `anonymousId`. `quote.started`'s properties become `{ product, district, channel, platform, campaign }`.
9. **The three saves** take `acquisition` in their input and pass it to `saveQuote()`, where it's required, so TypeScript finds every caller. A save that reuses a quote the gate saved before (`reuseQuoteId`) keeps that quote's channel.
10. **The event and the quote can disagree** when the visitor reloads between start and save (the save then sends `direct`). That's accepted. 9.5 counts quotes from `quotes` and starts from `events`, so neither total is wrong.
11. **Renewal quotes** (`offer.ts`) copy the three values from the quote that bought the renewed policy. For a bundle renewing on one quote, that's the first policy's quote (the two share one quote unless 6.1b's add-product saving joined them, in which case the first one in the bundle's own order wins).
12. **Data contract:** the three columns join `quotes`' `keep(...)`. They aren't personal data: no URL, referrer or click id is stored.

### The seed

13. **A channel per quote** from a separate fork, `root.fork("channel:<i>")` per crowd customer, so names, cars and dates keep their streams. The cast's demo customers get `direct`. Abandoned drafts get channels too.
14. **The mix, by product, in the seed's config** (the first quote is a new customer; later quotes are an existing customer, 6.1b):

    | | comparison_site | paid_search | paid_social | affiliate | email | organic | direct |
    |-|-|-|-|-|-|-|-|
    | Car, new | 55 | 12 | 5 | 6 | 0 | 8 | 14 |
    | Home, new | 40 | 15 | 6 | 7 | 0 | 12 | 20 |
    | Business, new | 0 | 30 | 10 | 10 | 0 | 25 | 25 |
    | Existing customer | 10 | 5 | 2 | 0 | 45 | 8 | 30 |

    A two-product quote uses the car row. Comparison sites split comparethemarket 35, moneysupermarket 30, gocompare 20, confused 15. Business has no comparison site, since none of the four sells it.
15. **Conversion by channel:** `buyChance` (0.25 single, 0.4 two items) is multiplied by comparison_site 0.6, paid_social 0.7, affiliate 0.85, paid_search 0.9, organic 1.1, direct 1.5, email 1.7, capped at 0.9. With the mix above, overall sales rise by about a quarter (1,376 to 1,746 policies on `dev` after the rebuild, 11 Dec 2026), because existing customers mostly come by email and direct; kept, since 9.5 compares channels, not totals. So comparison sites bring most car quotes and convert least, and direct and email convert best, as phase.md asks.
16. **Campaigns, a fixed list** (each tied to a platform and a product):

    | Channel | Platform | Campaigns |
    |-|-|-|
    | paid_search | google | `car-generic-search`, `car-brand-search`, `home-generic-search`, `business-search` |
    | paid_search | bing | `car-generic-search-bing`, `home-generic-search-bing` |
    | paid_social | meta | `car-new-drivers-video`, `home-movers-carousel` |
    | paid_social | tiktok | `car-young-drivers` |
    | paid_social | linkedin | `business-trades-lead` |
    | affiliate | awin | `cashback-car`, `cashback-home` |
    | affiliate | impact | `voucher-car`, `business-partners` |
    | email | — | `cross-sell-home`, `cross-sell-car`, `monthly-newsletter` |

    A quote draws only from the campaigns that match its product (`monthly-newsletter` fits any product). snapchat, pinterest, x and cj stay unused but valid.
17. **`quote.started` in the seed** gets the live event's properties: `{ product, district, channel, platform, campaign }` (today it writes `{}`). Its entity stays the seed's own (`quote` and the quote id, where live uses `quote_journey` and the journey id); each event carries its own channel, so 9.5 never needs to join a start to its quote for this.
18. **This rebuilds `dev`'s data** ([dev-database.md](../../dev-database.md) B). `dev` is also staging, so the rebuild wipes whatever 6.12/6.13 testing left there. Damion runs it after merge.

### The marketing files

19. **`vp run marketing:files`** (`scripts/marketing-files.ts`, with the logic in `scripts/marketing/` so it can be unit-tested without a database). It reads `DATABASE_URL_UNPOOLED` behind the seed's host guard (never `prod`). It only reads quotes created inside the seed's window (1 Nov 2025 to 31 Oct 2026), so E2E and preview quotes never change the files. Per ISO week (Monday, UTC), channel, platform, campaign and product, it reads the quotes started and the policies bought from them.
    - **Product is per item** (my call): a car-and-home quote counts once as a car quote and once as a home quote, each with the quote's channel. Policies are per item already.
    - **Quotes count in the week they started; policies in the week they were bought** (`policies.created_at`, my call). 9.7 reconciles by sale date, and that's what a comparison site's statement counts.
    - **Full weeks only** (my call): Monday 3 Nov 2025 to Monday 26 Oct 2026. The window's first two days (1–2 Nov 2025) fall in a week that would land in an October file outside the window, so they're left out. No quotes fall after the last week.
    - **Seasonality comes from the quotes:** the seed's month weights (January and September busier) already shape them, and spend follows quotes. The weekly noise is added on top.
    - **Business is seed-only:** the live app has no business journey yet, but the seed writes business quotes, so business campaigns and spend rows are real in the files. Comparison sites sell car and home only.
20. **Targets** (in a config object at the top of `scripts/marketing/targets.ts`, approximate UK figures: insurance is the dearest search vertical, and comparison sites charge a fixed fee per policy (FCA GI pricing study; CMA private motor investigation):

    | Channel | Cost per policy, car | home | business | Cost per click | Click-through rate |
    |-|-|-|-|-|-|
    | paid_search | £110–£170 | £80–£130 | £150–£240 | £6–£18 | 3–8% |
    | paid_social | £90–£150 | £70–£120 | £120–£200 | £0.60–£1.80 | 0.8–1.6% |
    | affiliate | £35–£55 (paid per sale) | £30–£50 | £45–£70 | — (clicks 3–6× quotes) | 0.5–1.5% |
    | comparison_site | fee per sale £45–£65 car, £35–£55 home (one fee per site, drawn once) | | | | appearance to click-through 2–5% |
    | email | cost per send £20–£60 plus 0.15p–0.4p per email | | | | |

21. **`marketing_spend`:** one row per week for every paid campaign that ran in it (a campaign runs from its first quote's week to the end of the window). Spend is the target cost per policy times the expected policies (that week's quotes × that channel and product's conversion over the whole window), with ±20% weekly noise and a small floor in weeks with no quotes, so a quiet week still costs something. Clicks are spend ÷ a cost per click from the range, never fewer than the week's quotes. Impressions are clicks ÷ the click-through rate. Affiliate spend is sales × the cost per sale.
22. **`comparison_site_fees`:** one row per week, site and product (car, home) with any quotes. `click_throughs` is quotes ÷ 0.85–0.95 (some click-throughs never start a quote). `appearances` is click_throughs ÷ the 2–5% rate. `sales_reported` is Kerb's policies from that site that week, except about one week in eight per site, where it's off by 1–3 (never below zero), for 9.7's reconciliation. `fee_pence` is sales_reported × the site's fee.
23. **`email_campaigns`:** each campaign sends every second Tuesday through the window. `sent` is the customers holding an active policy on that date (from `dev`) × 0.9–1.0 (never zero). Then delivered is 97–99% of sent, opened 25–40% of delivered, clicked 2–5% of delivered but never fewer than the quotes that campaign got before its next send, and unsubscribed 0.1–0.3% of delivered. `product` is the campaign's product, blank for the newsletter.
24. **Output** into a git-ignored `marketing-files/`: `kerb-marketing-YYYY-MM.xlsx` per month with all three sheets (each sheet named by its dataset key, header row as 6.12's template), plus `csv/<dataset>-YYYY-MM.csv`. A row's month is its `week` or `send_date` month, as 6.12's period check expects. It uses 6.12's own writer code where it fits, so headers can't drift. A month with no rows for a dataset gets no sheet or CSV for it.
25. **Deterministic:** noise comes from one fixed `MARKETING_SEED` through the seed's `Rng`, forked per week and campaign. The same `dev` gives byte-identical CSVs and workbooks with the same rows (the workbook's zip timestamps are fixed).

### Privacy

26. **No consent change:** nothing is stored in the browser, and the stored values aren't personal. The privacy notice's quote section gets one line: "We note the kind of site that sent you to us (for example a comparison site or an advert), not the address." (my call)

## Tests

From [phase.md](phase.md)'s test table, plus:

- **Unit, `sortVisit`:** each rule with its aliases; an unknown medium falls to the referrer; click ids; our own host and no referrer are `direct`; nothing but true direct lands on `direct`; platform `other` for an unknown paid source; non-slug campaigns dropped; a comparison site's campaign is always its key.
- **Unit, `acquisitionInput`:** the same rules as the database checks.
- **Integration:** quote start stores the channel on `quote.started` and refuses one outside the list; each save stores it on the quote; a gate reuse keeps the first quote's channel; a renewal copies the policy's; the checks refuse bad combinations; no URL or referrer appears anywhere in the row or event.
- **Unit, seed:** every quote has a valid acquisition; the shares land near the config (±5 points on 2000 customers); comparison sites convert least and email or direct best; the same seed gives the same plan.
- **Unit, marketing files** (on a fixture plan, no database): same input gives the same files; every workbook and CSV passes 6.12's parser and dataset checks; each channel and product's cost per policy, summed over the whole window (total spend ÷ total policies), lands inside its range (weeks are too small to check one by one); clicks never below quotes; some `sales_reported` differ from Kerb's count and most don't.
- **E2E:** the existing car journey lands on `/?utm_source=google&utm_medium=cpc&utm_campaign=car-generic-search`, saves, and the quote row has `paid_search` / `google` / `car-generic-search`.

## After merge (Damion)

1. Rebuild `dev` (dev-database.md B); it's staging too.
2. `vp run marketing:files`, then upload a month or two through `/staff/imports` to see them checked and stored.
3. 0040 reaches `prod` with the release build, as usual.

## Left to the builder

- The exact host lists' structure, and whether the referrer's domain list lives beside `COMPARISON_SITES`.
- How the seed passes the channel into `journey()`'s buy chance.
- The workbook's fixed timestamps, and whether 6.12's writer needs a small export for the script.
- Where the privacy notice line sits.
