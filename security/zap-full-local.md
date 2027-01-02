# ZAP full (active) scan, run locally

How the 8.1a active scan is set up, so it can be repeated. It attacks a local production build only, never staging or production ([the spec's anti-goals](../plan/phases/08-launch/01-security-review.md#scope)), and the build is pointed at a throwaway Neon branch so nothing it writes survives.

## What it talks to

| Service   | During the scan                                                             |
| --------- | --------------------------------------------------------------------------- |
| Postgres  | A new Neon branch made from `dev` for the scan, deleted afterwards          |
| Kerbie    | The mock model (`KERBIE_MOCK_MODEL=1`): no paid AI call                     |
| Stripe    | Test-mode keys only                                                         |
| Turnstile | Cloudflare's always-pass test keys                                          |
| Resend    | `RESEND_API_KEY=re_disabled`: Resend refuses every send                     |
| R2        | The `dev` bucket's keys (uploads ZAP makes are purged by the daily cleanup) |

## Steps

1. **Damion:** in Neon, create a branch `zap-<date>` from `dev`. Copy its pooled and direct connection strings, as `kerb_app`, with `sslmode=verify-full`.
2. In a fresh PowerShell (never in a file), set:
   - `DATABASE_URL`, `DATABASE_URL_UNPOOLED`: the branch's strings
   - `KERBIE_MOCK_MODEL=1`
   - `VITE_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA`, `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA`
   - `RESEND_API_KEY=re_disabled`. Not empty: PowerShell deletes a variable set to `""`, and `.env.local`'s real key fills the gap (found in the rotation dry run, 1 Jan 2027; the 30 Dec scan ran that way, so any email it triggered went out through dev's key, to ZAP's made-up addresses)
   - Stripe: the test-mode keys already in `.env.local`
3. Build and serve: `vp build`, then `vp preview --port 4173 --strictPort --host 127.0.0.1`. Check that the startup lines name the branch's host, not `dev` or prod. Without `--host`, Windows binds `localhost` to IPv6 `::1` only, and ZAP in Docker can't reach it through `host.docker.internal` ("ZAP failed to access"). Also set `$env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = "host.docker.internal"` before `vp preview`: otherwise Vite answers every request with `403 Blocked request. This host ... is not allowed`, and the scan finishes in minutes having seen 3 endpoints. Before scanning, check `curl -i -H "Host: host.docker.internal:4173" http://127.0.0.1:4173/` returns the page, not a 403.
4. Scan (Docker, the image pinned by digest):

   ```
   docker run --rm -t -v "${PWD}:/zap/wrk" ghcr.io/zaproxy/zaproxy@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c `
     zap-full-scan.py -t http://host.docker.internal:4173 -r zap-full.html -w zap-full.md -c .zap/rules.tsv
   ```

5. Check `zap-full.md` for emails and credential-bearing URLs, then save it as `security/scans/<date>-zap-full-local.md`. Delete `zap-full.html`.
6. Each medium or high alert becomes a finding in `src/features/security/findings.ts`, or a documented false positive in `.zap/rules.tsv`.
7. **Damion:** delete the `zap-<date>` branch in Neon.
