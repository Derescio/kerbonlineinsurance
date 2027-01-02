import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V6 Authentication (reviewed 23 Dec 2026). See results/index.ts.

const AUTH_TEST = "src/server/auth/auth.int.test.ts";
const TWO_FACTOR_TEST = "src/server/auth/two-factor.int.test.ts";

export const v06: RequirementResult[] = [
  {
    id: "V6.1.1",
    result: "pass",
    note: "The engineering guide sets out the defences against credential stuffing and brute force: Better Auth's database-backed limiter on sign-in, sign-up, reset and 2FA, the breached-password check, Turnstile, and the 2FA lockout.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "**Rate limits:** Better Auth's limiter backed by the database",
      },
    ],
  },
  {
    id: "V6.1.2",
    result: "fail",
    note: "There's no list of context-specific words (Kerb, Kerbie, insurance and the like) kept out of passwords; only the breached-password check runs.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/schemas.ts",
        contains: "export const passwordSchema",
      },
    ],
    finding: "F-010",
  },
  {
    id: "V6.1.3",
    result: "pass",
    note: "The ways in are documented together: email and password, Google, TOTP or a backup code as the second step, and the strict rules for linking Google to an existing account.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "### Authentication (Better Auth)" },
    ],
  },
  {
    id: "V6.2.1",
    result: "pass",
    note: "Passwords are at least 10 characters, checked in the form and again by Better Auth on the server.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/schemas.ts",
        contains: "export const PASSWORD_MIN = 10",
      },
      { kind: "test", path: AUTH_TEST, contains: "refuses a password under 10 characters" },
    ],
  },
  {
    id: "V6.2.2",
    result: "fail",
    note: "A signed-in customer can't change their password from Settings: the only way is “Forgotten your password?”, which emails a reset link. Better Auth's change endpoint is there and guarded, but no screen uses it.",
    evidence: [
      {
        kind: "code",
        path: "src/features/account/SecuritySection.tsx",
        contains: "use “Forgotten your password?” on the log-in page",
      },
    ],
    finding: "F-012",
  },
  {
    id: "V6.2.3",
    result: "pass",
    note: "Better Auth's change-password endpoint requires the current password and the new one, checks the new one against breached passwords, and ends the other sessions.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/breached-password.ts",
        contains: '"/change-password": "newPassword"',
      },
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "**Password change:** our before hook forces `revokeOtherSessions: true`",
      },
    ],
  },
  {
    id: "V6.2.4",
    result: "pass",
    note: "New passwords are checked against Have I Been Pwned's breached list, which holds every common password. Only the first five characters of the hash leave the server.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "refuses a breached password with the 4.3 message",
      },
    ],
  },
  {
    id: "V6.2.5",
    result: "pass",
    note: "No composition rules: any characters, only a length of 10 to 128.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/schemas.ts",
        contains: "export const passwordSchema",
      },
    ],
  },
  {
    id: "V6.2.6",
    result: "pass",
    note: "Every password field is type=password.",
    evidence: [
      { kind: "code", path: "src/features/auth/LoginForm.tsx", contains: 'type="password"' },
    ],
  },
  {
    id: "V6.2.7",
    result: "pass",
    note: "Paste isn't blocked, and the fields carry autocomplete current-password and new-password so password managers fill and save them.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/LoginForm.tsx",
        contains: 'autoComplete="current-password"',
      },
      {
        kind: "code",
        path: "src/features/auth/SignUpForm.tsx",
        contains: 'autoComplete="new-password"',
      },
    ],
  },
  {
    id: "V6.2.8",
    result: "pass",
    note: "The password is checked exactly as typed: the schema doesn't trim, truncate or change its case (only the email is trimmed and lower-cased).",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/schemas.ts",
        contains: "export const passwordSchema = z\n  .string()\n  .min(PASSWORD_MIN",
      },
    ],
  },
  {
    id: "V6.2.9",
    result: "pass",
    note: "Passwords up to 128 characters are allowed.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/schemas.ts",
        contains: "export const PASSWORD_MAX = 128",
      },
    ],
  },
  {
    id: "V6.2.10",
    result: "pass",
    note: "Passwords never expire; nobody is made to change one on a schedule.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: "maxPasswordLength: PASSWORD_MAX",
      },
    ],
  },
  {
    id: "V6.2.11",
    result: "fail",
    note: "As in V6.1.2: no context-specific word list is checked.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/schemas.ts",
        contains: "export const passwordSchema",
      },
    ],
    finding: "F-010",
  },
  {
    id: "V6.2.12",
    result: "pass",
    note: "Sign-up, reset and change all check the new password against Have I Been Pwned. If the service is down the check lets the password through, so sign-up never breaks.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "refuses a breached password with the 4.3 message",
      },
    ],
  },
  {
    id: "V6.3.1",
    result: "pass",
    note: "Ten sign-in attempts per 15 minutes per IP, then 429, each one recorded. 2FA codes have their own limit and lockout.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "allows 10 sign-in attempts in 15 minutes, then answers 429 and records it",
      },
      {
        kind: "test",
        path: TWO_FACTOR_TEST,
        contains: "10 wrong codes in a row lock both modes for 15 minutes",
      },
    ],
  },
  {
    id: "V6.3.2",
    result: "pass",
    note: "There are no default accounts. Staff are added one by one by an admin; the seed accounts exist only on dev, and the seed script refuses to run inside a Vercel build or against prod.",
    evidence: [
      {
        kind: "test",
        path: "scripts/seed/guard.test.ts",
        contains: "refuses inside a Vercel build before anything else",
      },
    ],
  },
  {
    id: "V6.3.3",
    result: "fail",
    note: "2FA is required for staff before any staff page loads, but optional for customers, who can sign in with a password alone.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "Optional for customers (setup at `/account/two-factor`",
      },
    ],
    finding: "F-011",
  },
  {
    id: "V6.3.4",
    result: "pass",
    note: "There's no way round the second step: a session that still owes a code reaches only an allowlist of endpoints (verify, sign-out, get-session, Google's routes), so an endpoint added in an upgrade starts refused.",
    evidence: [
      {
        kind: "test",
        path: TWO_FACTOR_TEST,
        contains: "a session owing a code is refused everywhere else",
      },
      {
        kind: "test",
        path: TWO_FACTOR_TEST,
        contains:
          "the allowlist is the verify endpoints, sign-out, get-session and Google's routes",
      },
    ],
  },
  {
    id: "V6.3.7",
    result: "fail",
    note: "A password reset ends every session and is recorded, but the customer isn't sent an email saying their password changed.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: 'await record({ type: "password_reset", userId: user.id, headers })',
      },
    ],
    finding: "F-016",
    why: "A 'your password was changed' email is how a customer learns their account was taken over.",
  },
  {
    id: "V6.4.1",
    result: "pass",
    note: "Kerb issues no initial passwords. Verification and reset links are random, single-use, and last 6 hours and 1 hour.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "a verification email carries its template and a link that lasts 6 hours",
      },
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "a reset email carries its template and a link that lasts 1 hour",
      },
    ],
  },
  {
    id: "V6.4.2",
    result: "pass",
    note: "There are no password hints or secret questions anywhere.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "**Email + password:** minimum 10 characters",
      },
    ],
  },
  {
    id: "V6.4.3",
    result: "pass",
    note: "A reset changes the password and ends every session, but doesn't sign anyone in: the next sign-in still asks for the 2FA code.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "emails a one-hour link, resets, signs out every session and records both steps",
      },
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "a password sign-in after enableTwoFactor asks for the second step",
      },
    ],
  },
  {
    id: "V6.4.4",
    result: "fail",
    note: "Losing a phone without backup codes is handled by an admin script that turns 2FA off, but the identity checks to make before running it aren't written down.",
    evidence: [
      {
        kind: "code",
        path: "scripts/reset-two-factor.ts",
        contains: "For a staff member who has lost their phone and their backup codes",
      },
    ],
    finding: "F-015",
  },
  {
    id: "V6.5.1",
    result: "fail",
    note: "Backup codes work once, but a TOTP code can be used again within its 30-second window: Better Auth's TOTP check doesn't record codes already used.",
    evidence: [
      {
        kind: "test",
        path: TWO_FACTOR_TEST,
        contains: "a backup code stamps too, with method backup_code",
      },
    ],
    finding: "F-013",
  },
  {
    id: "V6.5.2",
    result: "fail",
    note: "Backup codes (about 52 bits each) are stored encrypted with the auth secret, not hashed, so anyone holding the database and the secret could read them.",
    evidence: [{ kind: "code", path: "src/server/auth/auth.ts", contains: "backupCodeOptions" }],
    finding: "F-014",
  },
  {
    id: "V6.5.3",
    result: "pass",
    note: "TOTP secrets and backup codes come from Better Auth's cryptographically secure generator (Web Crypto).",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: 'generateRandomString(10, "A-Z", "0-9")',
      },
    ],
  },
  {
    id: "V6.5.4",
    result: "pass",
    note: "Backup codes are 10 random capitals and digits (about 52 bits); TOTP codes are 6 digits.",
    evidence: [
      {
        kind: "test",
        path: TWO_FACTOR_TEST,
        contains: "backup codes are ten XXXXX-XXXXX in capitals",
      },
    ],
  },
  {
    id: "V6.5.5",
    result: "pass",
    note: "TOTP codes last one 30-second step. Kerb has no out-of-band codes: email isn't a factor.",
    evidence: [{ kind: "code", path: "src/server/auth/auth.ts", contains: 'issuer: "Kerb"' }],
  },
  {
    id: "V6.6.1",
    result: "not-applicable",
    note: "Kerb never sends one-time codes by SMS or phone.",
    evidence: [],
  },
  {
    id: "V6.6.2",
    result: "not-applicable",
    note: "Kerb has no out-of-band authentication: the second factor is TOTP or a backup code.",
    evidence: [],
  },
  {
    id: "V6.6.3",
    result: "pass",
    note: "Code checks are rate limited to 10 per 15 minutes per IP, and 10 wrong codes lock code checks for 15 minutes in both sign-in and signed-in modes.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "the verify rate limit refuses the 11th try (4.6)",
      },
      {
        kind: "test",
        path: TWO_FACTOR_TEST,
        contains: "wrong codes in either mode add up to one lockout",
      },
    ],
  },
  {
    id: "V6.8.1",
    result: "pass",
    note: "Google can't take over a Kerb account: only an email Google has verified is matched, and an account whose own email is verified is never merged automatically. Its owner connects Google while signed in.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "refuses to merge into an account whose email is verified",
      },
      {
        kind: "test",
        path: AUTH_TEST,
        contains: "a different signed-in user doesn't count as explicit",
      },
    ],
  },
  {
    id: "V6.8.2",
    result: "pass",
    note: "Google sign-in uses the authorisation-code flow with a state value and PKCE: the ID token comes straight from Google's token endpoint over TLS, in exchange for a code only this browser's verifier can redeem.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/google-pkce.test.ts",
        contains: "sends the state and a S256 PKCE challenge with the code flow",
      },
    ],
  },
  { id: "V6.8.3", result: "not-applicable", note: "Kerb doesn't use SAML.", evidence: [] },
  {
    id: "V6.8.4",
    result: "not-applicable",
    note: "Kerb doesn't rely on Google for authentication strength: staff need Kerb's own 2FA whether they sign in with a password or Google.",
    evidence: [],
  },
];
