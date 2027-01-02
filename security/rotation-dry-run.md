# Secret-rotation dry run (8.1a)

How each secret is rotated, tried once end to end, timed, with what broke. The spec is [decision 9](../plan/phases/08-launch/01-security-review.md#the-automated-evidence-81a). It touches nothing staging, previews or prod use:

- **Part A, secrets tied to the database** (`AUDIT_HMAC_KEYS`, `BETTER_AUTH_SECRET`, the database password) are rotated on a new Neon branch made from `dev`, against a local production build.
- **Part B, service keys** (Google OAuth, Turnstile, Resend, Stripe, R2, Anthropic): a **second** key is made in each dashboard, proved to work, then revoked. The live keys never change.
- **Part C, the OAuth proxy secret**, can't be exercised locally and is written up as a procedure.

Nothing in this file is a secret: no key, password, connection string or email address. **Run by Damion, 30 Dec 2026 to 1 Jan 2027; the results are in each table.**

---

## Before you start (10 min)

1. **Neon:** create a branch `rot-<date>` with **`dev` as its parent** (Neon offers the default branch), and set its expiry to 48 hours or none: at 24 hours it can disappear mid-run (30 Dec run, during Part B). Copy only its endpoint id (`ep-…`, before the first dot): a new branch has dev's `kerb_app` password, so the string is built from `.env.local`'s with the host swapped (`$dev -replace '@ep-[^.]+\.', '@<endpoint id>.'`), and no password is copied by hand. Never use the owner string Neon offers: the app runs as `kerb_app`. Every step runs in one window: settings in another window don't reach the preview.
2. **A fresh PowerShell window** in the repo folder. Every value below goes in this window only, never in a file. Remember the colon in `$env:`.
3. **Base settings** (the same as the ZAP scan):
   ```powershell
   $env:DATABASE_URL_UNPOOLED = '<rot branch, direct>'
   $env:DATABASE_URL = $env:DATABASE_URL_UNPOOLED -replace '@(ep-[^.]+)\.', '@$1-pooler.'
   $env:KERBIE_MOCK_MODEL = "1"
   $env:VITE_PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA"
   $env:TURNSTILE_SECRET_KEY = "1x0000000000000000000000000000000AA"
   $env:RESEND_API_KEY = "re_disabled"   # not "": PowerShell deletes a variable set to "", and .env.local's real key fills the gap
   $env:BETTER_AUTH_URL = "http://127.0.0.1:4173"   # else sign-up fails with "Invalid origin"; .env.local trusts localhost:3000 only
   ($env:DATABASE_URL -split '@')[1].Split('/')[0]   # must be the rot branch's -pooler host
   ```
   Before starting the preview, prove the string works: `node -e "new (require('pg').Client)({connectionString:process.env.DATABASE_URL_UNPOOLED}).connect().then(c=>{console.log('OK');process.exit(0)},e=>{console.log(e.code,e.message);process.exit(1)})"` must print `OK`. If it prints `28P01` (password failed), reset `kerb_app`'s password on the `rot-` branch only (Neon → Roles), and build the URL around it: `"postgresql://kerb_app:$pw@<endpoint host>/neondb?sslmode=verify-full"`.
4. **Audit keys in the shell.** The scripts refuse to sign another database with `.env.local`'s keys. Copy dev's two values from `.env.local` into the shell as they are:
   ```powershell
   $env:AUDIT_HMAC_KEYS = 'v1:<dev key from .env.local>'
   $env:AUDIT_HMAC_ACTIVE_VERSION = 'v1'
   ```
5. **Build and serve:** `vp build; if ($?) { vp preview --port 4173 --strictPort --host 127.0.0.1 }`, then open `http://127.0.0.1:4173`. To change a setting later, press Ctrl+C, set it, then restart the preview. Rebuild only for a `VITE_PUBLIC_` value, which is baked into the build.
6. **The test account:** sign up at `/signup` with an address you can read. Turn on 2FA with an authenticator app from the account's security settings, sign out, and sign back in with a code. Keep the authenticator entry; Part A needs it.

---

## Part A: secrets tied to the database

### A1. Audit HMAC key, v1 to v2

Expected: nothing breaks. Old rows keep verifying with v1, new rows sign with v2, and no row is rewritten.

1. **Write one row signed with v1:** stop the preview, then run `vp run auth:make-admin <test email> --name "Rotation test"`. It writes a `staff.added` row.
2. **Check:** `vp run audit:verify` should say "Chain OK". The shell's R2 settings come from `.env.local`, so it checks dev's bucket: anchors written for dev after the branch was made may not match this branch. That's expected here; the chain line is what counts.
3. **Make a v2 key** (32 random bytes, from the system's secure random generator):
   ```powershell
   $b = [byte[]]::new(32); [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $v2 = [Convert]::ToBase64String($b)
   $env:AUDIT_HMAC_KEYS = "$($env:AUDIT_HMAC_KEYS),v2:$v2"
   $env:AUDIT_HMAC_ACTIVE_VERSION = 'v2'
   ```
4. Restart the preview and do one thing that writes an audit row. For example, as the new admin, open the staff area and change a setting, or run `vp run auth:make-admin <second email> --name "Rotation test 2"` for a second account.
5. **Check:** `vp run audit:verify` should say "Chain OK", with one more row.
   Before step 4, check both keys are loaded (prints labels only): `"keys: " + (($env:AUDIT_HMAC_KEYS -split ',' | ForEach-Object { ($_ -split ':')[0] }) -join ',') + " | active: $env:AUDIT_HMAC_ACTIVE_VERSION"` must say `keys: v1,v2 | active: v2`. Use a fresh account for the `make-admin` in step 4, so a new row is written.
6. **The negative check:** set `$env:AUDIT_HMAC_KEYS` back to v1 only **and** `$env:AUDIT_HMAC_ACTIVE_VERSION` to `v1`, then run `audit:verify`. It must report the v2 row as `unknown_key_version`. Then set both keys back, with v2 active. (Removing the key alone fails earlier, with `AuditConfigError`: Kerb won't load audit settings whose active version has no key, so a half-done rotation fails closed. For the runbook: load the new key before switching the active version.)

Run 30–31 Dec 2026 on the branch `rot-` (955 rows, copied from dev):

| Step                                            | Result / what broke                                                                                                                                                                                                          |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| v1 row written, chain OK                        | Chain OK: 955 rows. The 3 anchors in `kerb-dev` belong to an earlier dev chain and were set aside, as expected.                                                                                                              |
| v2 added and active, new row, chain OK          | Chain OK: 957 rows; row 957 signed `v2`, the older rows still verify with `v1`. The first attempt (row 956) signed `v1`: step 3 hadn't run in that window. The key-label check before step 4 is there because of it.         |
| v2 removed: v2 row fails as unknown_key_version | `Chain broken at row 957: unknown_key_version.` Removing the key while `v2` was still active failed earlier, with `AuditConfigError` (`unknown_active_version`): Kerb won't load audit settings whose active key is missing. |

**A1 verdict: rotates without breaking anything.** A half-done rotation fails closed: with the active version's key missing, no audit row can be written, so every audited write is refused rather than signed wrongly.

### A2. BETTER_AUTH_SECRET

Expected: every session ends, password sign-in still works, and **2FA fails** for the enrolled account (`invalid tag`), because the TOTP secret was encrypted with the old value. This is the spec's known weak spot, and 8.1b decides between a re-encryption step and an accepted risk.

1. Stay signed in to the test account in the browser.
2. Generate a new secret the same way as `$v2` above, set `$env:BETTER_AUTH_SECRET` to it, and restart the preview.
3. Note what happens to:
   - (a) the open session (refresh the page);
   - (b) signing in with the password;
   - (c) the 2FA code step.
4. **The way back:** stop the preview and run `vp run auth:reset-two-factor <test email>`. Restart the preview, sign in, and enrol 2FA again. Time it: this is the runbook's recovery step for every enrolled user.

| Step                          | Result / what broke                                                                                                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open session after rotation   | Ended: a refresh went to the sign-in page.                                                                                                                                         |
| Password sign-in              | Works.                                                                                                                                                                             |
| 2FA code                      | **Fails.** The browser shows "We couldn't check your code. Something went wrong on our side. Try again in a minute.", which doesn't tell the user it's their 2FA.                  |
| reset-two-factor and re-enrol | Works: `auth:reset-two-factor`, then sign in and enrol again. A few minutes for one account, and it's per user: every enrolled customer and all staff (2FA is required for staff). |

**A2 verdict: finding F-034 (medium).** The TOTP secrets are encrypted with `BETTER_AUTH_SECRET` and can't be re-encrypted, so a rotation locks out everyone with 2FA until each is reset. 8.1b chooses between a re-encryption step (decrypt with the old secret, encrypt with the new, in one script) and an accepted risk with the reset steps in the runbook.

### A3. The database password

Expected: the old connection string stops working, the new one works, and the app needs a restart with the new string. Neon roles belong to each branch, so this changes nothing on `dev`.

1. Neon → the `rot-` branch → Roles → `kerb_app` → **Reset password**. Copy the new direct string.
2. Without changing anything, refresh a page that reads the database, such as the account page. Note what happens: open connections may keep working for a while.
3. Restart the preview with the old string, and note the error.
4. Set the new string (both variables, as in step 3 of "Before you start"), restart, and sign in.

| Step                            | Result / what broke                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Password reset in Neon          | Done on the `rot-` branch only.                                                                                                                                                                                                                                                                                                                              |
| Running app, old string         | **Failed within seconds**, before a page was refreshed: Neon ends the role's open connections on reset, and every session lookup returned `28P01`.                                                                                                                                                                                                           |
| Restart, old string             | The home page loads (its reviews block fails quietly); signing in shows "Something went wrong. Please refresh the page and try again." Kerb's own log line is safe (`[server fn] { name: 'APIError', pgCode: '28P01' }`), but Better Auth's error logger prints the failed query with its parameters, and the parameter is the session token: finding F-035. |
| Restart, new string, sign-in OK | Sign-in and 2FA work. Existing sessions survive: their rows were never touched, so nobody is signed out.                                                                                                                                                                                                                                                     |

**A3 verdict: downtime from the reset until the new string is deployed.** On Vercel that's the reset, the two variables, and a redeploy: a few minutes of errors for everyone. The zero-downtime way is a second role with the same grants: switch Vercel to it, redeploy, then drop the old role.

---

## Part B: service keys (second key, prove it, revoke it)

Each step is the same pattern. Make a second key in the dashboard, set it in the shell, restart the preview (or rebuild, for `VITE_PUBLIC_`), prove it works, revoke the second key, and note how long the whole loop took. Afterwards, check the live key still works by loading the staging site.

| Service                | Second key                                                                                                                            | Shell variable(s)                                                                | Proof                                                                                                                             | Revoke                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| **Google OAuth**       | Google Cloud → the **staging** OAuth client → Add secret                                                                              | none                                                                             | Run the check below; the local build can't sign in with Google, because the clients only allow the staging and prod redirect URLs | Disable, then delete, the second secret              |
| **Turnstile**          | Cloudflare → Turnstile → a **new widget** for `127.0.0.1`. Don't rotate the existing widget's secret, which would change the live key | `VITE_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (rebuild)               | Sign up a second account: the check passes                                                                                        | Delete the widget                                    |
| **Resend**             | Resend → API keys → new key, sending access, limited to Kerb's domain                                                                 | `RESEND_API_KEY`                                                                 | `/forgot-password` for the test account: the email arrives                                                                        | Delete the key                                       |
| **Stripe** (test mode) | Dashboard → Developers → API keys → **Create secret key** (test mode)                                                                 | `STRIPE_SECRET_KEY`; `STRIPE_WEBHOOK_SECRET` from `stripe listen --print-secret` | `stripe listen --forward-to 127.0.0.1:4173/api/webhooks/stripe`, then buy a quote with card 4242: the policy goes live            | Delete the second key                                |
| **R2**                 | Cloudflare → R2 → API token, Object Read & Write, the **dev** bucket only                                                             | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`                                       | Upload a photo to a claim, then open it                                                                                           | Delete the token                                     |
| **Anthropic**          | Console → API keys → new key                                                                                                          | `ANTHROPIC_API_KEY`; remove `KERBIE_MOCK_MODEL`                                  | `vp run kerbie:live-check` (well under 1p), then one Kerbie question in the browser                                               | Delete the key, then set `KERBIE_MOCK_MODEL=1` again |

**The Google check,** which touches no account. Google answers `invalid_grant` when the client ID and secret are right (and the code is fake), and `invalid_client` when the secret is wrong:

```powershell
$body = @{ grant_type='authorization_code'; code='dry-run'; redirect_uri='https://<staging host>/api/auth/callback/google'; client_id='<staging client id>'; client_secret='<second secret>' }
try { Invoke-RestMethod -Method Post https://oauth2.googleapis.com/token -Body $body } catch { $_.ErrorDetails.Message }
```

Run it in a second window (the preview holds the first). Windows PowerShell 5.1 can leave `ErrorDetails` empty, so if nothing prints, read the response body from `$_.Exception.Response.GetResponseStream()`. First a **control** with `client_secret='wrong-secret'`: it must give `invalid_client`, or Google is rejecting the fake code before the secret and the test proves nothing. Then the second secret (expect `invalid_grant`), and again after deleting it (expect `invalid_client`).

Run 1 Jan 2027. The first branch expired during Part B, so it ran on a second branch made from `dev`, with `BETTER_AUTH_SECRET` and the audit keys back to dev's.

| Service      | Result / what broke                                                                                                                                                                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google OAuth | Second secret accepted (`400 invalid_grant`, "Malformed auth code"); the control with a wrong secret got `401 invalid_client`, so Google checks the secret first and the test counts. After deletion, the same secret was refused at once (`401 invalid_client`).                        |
| Turnstile    | New widget: the check passed and the sign-up went through. Widget deleted: "Invalid sitekey" at once, no token, sign-up blocked. Rotating Turnstile means a new widget and a redeploy (the site key is in the build); delete the old widget only once the new build is live.             |
| Resend       | New key sent the reset email. Two setbacks: a value from the wrong variable was pasted into `RESEND_API_KEY` (Resend: `401 API key is invalid`), and the reset limit (3 per 15 minutes) then held, with a clear message. Both failed sends were logged as a bare `Error`: finding F-036. |
| Stripe       | New test-mode key: checkout, a 4242 purchase, every webhook event `200`, policy live. Key deleted: pricing a change shows "We couldn't price this change. Try again.", no Stripe events, and the log says only `[server fn] { name: 'Error' }` (F-036).                                  |
| R2           | New token (Object Read & Write, `kerb-dev` only): photo and thumbnail uploaded and displayed. Needed `http://127.0.0.1:4173` added to `kerb-dev`'s CORS for the test, removed afterwards; the test objects were deleted by hand, because their rows were on the branch.                  |
| Anthropic    | New key: `kerbie:live-check` passed and Kerbie answered in the browser. Key deleted: Kerbie's friendly error, and a useful log line: `[kerbie] model call failed { name: 'AI_APICallError', status: 401, requestId }`, no key.                                                           |

---

## Part C: OAUTH_PROXY_SECRET (procedure only)

The OAuth proxy only runs on Vercel Staging and Preview (`src/server/auth/origins.ts`), so a local build can't exercise it. It's a value Kerb makes itself, not one from a dashboard. To rotate it:

1. Generate a new value (as `$v2`).
2. Set it on **both** Staging and Preview in Vercel at the same time.
3. Redeploy staging.

A Google sign-in that's in progress during the switch fails once and works on retry. Record this as a procedure, not a dry run.

---

## What the run taught (for the 8.2 runbook)

1. **Order matters for versioned keys:** load the new key, then switch the active version, then retire the old one only when nothing signed with it needs checking. The reverse fails closed (A1).
2. **`BETTER_AUTH_SECRET` is the expensive one:** it signs everyone out and locks out 2FA (F-034). Until 8.1b decides, rotate it only for a real leak, and plan the 2FA resets.
3. **The database password means downtime** unless it's done with a second role (A3).
4. **Service keys rotate cleanly:** all six made a second key, proved it, and revoked it, with revocation taking effect at once where it was checked (Google, Turnstile, Stripe, Anthropic).
5. **Check each value before setting it.** Values went into the wrong variable twice in this run. A real rotation should check each prefix before using it: `re_` (Resend), `sk_test_` or `sk_live_` (Stripe), `sk-ant-` (Anthropic), `postgresql://` (the database, as `kerb_app`).
6. **PowerShell deletes a variable set to `""`**, and the build's `.env.local` then fills it in. Use a dummy value (`re_disabled`) to switch a service off.
7. **A real rotation came out of it:** a branch's owner connection string was pasted into a chat during the run. Branches copy their parent's passwords, so dev's `neondb_owner` password is being reset, with every place that uses it updated.

## Finish (5 min)

1. Check that every second key, token and widget from Part B is deleted.
2. Delete the `rot-` branch in Neon.
3. Close the PowerShell window.
4. Tell the builder the tables are filled in. The builder then adds the results as evidence, turns the steps into the 8.2 runbook's "leaked key" section, and records the A2 outcome as a finding for 8.1b.
