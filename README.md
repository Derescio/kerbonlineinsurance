# Kerb

The website for Kerb, a fictional UK car insurer: quote, buy (fake payment), manage a policy, file a claim, and ask Kerbie, the AI assistant. It's a demo, so no real cover is sold.

Built with [Vite+](https://viteplus.dev) and [TanStack Start](https://tanstack.com/start). The build plan is in [plan/](plan/README.md).

## Status

Live at https://kerbonlineinsurance.vercel.app. 74 of 92 slices done.

| Phase                 |                                                                                                                                          | Tag                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1. Setup              | done                                                                                                                                     | `s1-setup`          |
| 2. Design system      | done                                                                                                                                     | `s2-Design-System`  |
| 3. Landing            | done: landing page from Figma, cookie consent, PostHog analytics and the first A/B test                                                  | `s3-landing`        |
| 4. Data and auth      | done: Postgres and migrations, accounts with Google and 2FA, permissions, an audit chain, uploads to R2, background jobs                 | `s4-Data-Auth`      |
| 5. Quote              | done: the car and home quote journey from Figma, priced by a tested `priceQuote()`, a car and home bundle, paid with Stripe in test mode | `s5-quote`          |
| 6. Account and claims | done: dashboard, policy changes, renewals and cancellation, claims with a live tracker, reviews, staff tools, spreadsheet imports        | `s6-account-claims` |
| 7. Kerbie             | done: the AI assistant, answering guests and signed-in customers, making confirmed policy changes, with spend caps and a model per role  | `s7-kerbie`         |
| 8. Launch             | next                                                                                                                                     |                     |

Progress per slice is in [plan/build-plan.md](plan/build-plan.md).

## Run it

Needs [Vite+](https://viteplus.dev/guide/) (`vp`). It manages Node and pnpm for you.

```sh
vp install        # dependencies
vp config         # once per clone: installs the pre-commit hook
vp dev            # dev server on http://localhost:3000
```

Copy `.env.example` to `.env.local` when a slice needs real values. Analytics is optional: without `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` and `VITE_PUBLIC_POSTHOG_HOST` the site runs as normal, untracked, with no cookie bar.

## Checks

```sh
vp check          # format, lint and type-check
vp check --fix    # fix what can be fixed
vp run db:test:up # once per session: test Postgres in Docker (needs Docker Desktop running)
vp test           # Vitest: unit, component (real Chromium) and integration (real Postgres) tests
vp build          # production build
```

End-to-end tests (Playwright) run against a build or a deploy:

```sh
vp build && vp preview                                   # then, in another terminal:
BASE_URL=http://localhost:4173 vp exec playwright test   # or BASE_URL=<preview URL>
```

On Vercel previews they also need `VERCEL_AUTOMATION_BYPASS_SECRET` (from `.env.local`). The `e2e` workflow runs them on every preview and staging deploy.

The pre-commit hook runs `vp staged`, which formats and lints only the staged files.

## Database

Neon Postgres in London: branch `prod` for Production, `dev` for Staging, Preview and local. Schema in `src/server/db/schema.ts`, migrations in `drizzle/`.

```sh
vp run db:generate   # after a schema change: writes the migration SQL (review it, commit both)
vp run db:migrate    # applies migrations to dev (from .env.local)
```

Never `drizzle-kit push`. Staging and Production builds apply migrations themselves ([plan/engineering.md §3](plan/engineering.md#3-database-migrations-drizzle)).

## Layout

```
src/
  routes/        pages and API routes (TanStack file routes)
  components/    Kerb design system (phase 2)
  features/      landing, quote, claims, account, kerbie: UI + server functions per feature
  server/        server-only code: env, cache headers, db, auth
  lib/           shared utilities (browser-safe), incl. analytics.ts: the only way into PostHog
  styles/        tokens + global CSS (phase 2)
public/          favicons and static files
e2e/             Playwright end-to-end tests
plan/            the build plan
```

Folders appear when the first slice needs them. Imports use the `#/` alias for `src/`, for example `import { env } from "#/server/env"`.
