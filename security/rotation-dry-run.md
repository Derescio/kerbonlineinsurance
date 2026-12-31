# Secret-rotation dry run (8.1a)

How each secret is rotated, tried once end to end, timed, with what broke. The spec is [decision 9](../plan/phases/08-launch/01-security-review.md#the-automated-evidence-81a). It touches nothing staging, previews or prod use:

- **Part A, secrets tied to the database** (`AUDIT_HMAC_KEYS`, `BETTER_AUTH_SECRET`, the database password) are rotated on a new Neon branch made from `dev`, against a local production build.
- **Part B, service keys** (Google OAuth, Turnstile, Resend, Stripe, R2, Anthropic): a **second** key is made in each dashboard, proved to work, then revoked. The live keys never change.
- **Part C, the OAuth proxy secret**, can't be exercised locally and is written up as a procedure.

Nothing in this file is a secret: no key, password, connection string or email address. Write times as `hh:mm`, and "what broke" in plain words.

---

## Before you start (10 min)

1. **Neon:** create a branch `rot-<date>` from `dev`. Copy its direct connection string as `kerb_app`.
2. **A fresh PowerShell window** in the repo folder. Every value below goes in this window only, never in a file. Remember the colon in `$env:`.
3. **Base settings** (the same as the ZAP scan):
   ```powershell
   $env:DATABASE_URL_UNPOOLED = '<rot branch, direct>'
   $env:DATABASE_URL = $env:DATABASE_URL_UNPOOLED -replace '@(ep-[^.]+)\.', '@$1-pooler.'
   $env:KERBIE_MOCK_MODEL = "1"
   $env:VITE_PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA"
   $env:TURNSTILE_SECRET_KEY = "1x0000000000000000000000000000000AA"
   $env:RESEND_API_KEY = ""
   ($env:DATABASE_URL -split '@')[1].Split('/')[0]   # must be the rot branch's -pooler host
   ```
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
6. **The negative check:** set `$env:AUDIT_HMAC_KEYS` back to v1 only, then run `audit:verify`. It must report the v2 row as `unknown_key_version`. Then set both keys back.

| Step                                            | Start | End | Result / what broke |
| ----------------------------------------------- | ----- | --- | ------------------- |
| v1 row written, chain OK                        |       |     |                     |
| v2 added and active, new row, chain OK          |       |     |                     |
| v2 removed: v2 row fails as unknown_key_version |       |     |                     |

### A2. BETTER_AUTH_SECRET

Expected: every session ends, password sign-in still works, and **2FA fails** for the enrolled account (`invalid tag`), because the TOTP secret was encrypted with the old value. This is the spec's known weak spot, and 8.1b decides between a re-encryption step and an accepted risk.

1. Stay signed in to the test account in the browser.
2. Generate a new secret the same way as `$v2` above, set `$env:BETTER_AUTH_SECRET` to it, and restart the preview.
3. Note what happens to:
   - (a) the open session (refresh the page);
   - (b) signing in with the password;
   - (c) the 2FA code step.
4. **The way back:** stop the preview and run `vp run auth:reset-two-factor <test email>`. Restart the preview, sign in, and enrol 2FA again. Time it: this is the runbook's recovery step for every enrolled user.

| Step                          | Start | End | Result / what broke |
| ----------------------------- | ----- | --- | ------------------- |
| Open session after rotation   |       |     |                     |
| Password sign-in              |       |     |                     |
| 2FA code                      |       |     |                     |
| reset-two-factor and re-enrol |       |     |                     |

### A3. The database password

Expected: the old connection string stops working, the new one works, and the app needs a restart with the new string. Neon roles belong to each branch, so this changes nothing on `dev`.

1. Neon → the `rot-` branch → Roles → `kerb_app` → **Reset password**. Copy the new direct string.
2. Without changing anything, refresh a page that reads the database, such as the account page. Note what happens: open connections may keep working for a while.
3. Restart the preview with the old string, and note the error.
4. Set the new string (both variables, as in step 3 of "Before you start"), restart, and sign in.

| Step                            | Start | End | Result / what broke |
| ------------------------------- | ----- | --- | ------------------- |
| Password reset in Neon          |       |     |                     |
| Running app, old string         |       |     |                     |
| Restart, old string             |       |     |                     |
| Restart, new string, sign-in OK |       |     |                     |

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

Run it with the second secret (expect `invalid_grant`), and again after deleting it (expect `invalid_client`).

| Service      | Start | End | Result / what broke |
| ------------ | ----- | --- | ------------------- |
| Google OAuth |       |     |                     |
| Turnstile    |       |     |                     |
| Resend       |       |     |                     |
| Stripe       |       |     |                     |
| R2           |       |     |                     |
| Anthropic    |       |     |                     |

---

## Part C: OAUTH_PROXY_SECRET (procedure only)

The OAuth proxy only runs on Vercel Staging and Preview (`src/server/auth/origins.ts`), so a local build can't exercise it. It's a value Kerb makes itself, not one from a dashboard. To rotate it:

1. Generate a new value (as `$v2`).
2. Set it on **both** Staging and Preview in Vercel at the same time.
3. Redeploy staging.

A Google sign-in that's in progress during the switch fails once and works on retry. Record this as a procedure, not a dry run.

---

## Finish (5 min)

1. Check that every second key, token and widget from Part B is deleted.
2. Delete the `rot-` branch in Neon.
3. Close the PowerShell window.
4. Tell the builder the tables are filled in. The builder then adds the results as evidence, turns the steps into the 8.2 runbook's "leaked key" section, and records the A2 outcome as a finding for 8.1b.
