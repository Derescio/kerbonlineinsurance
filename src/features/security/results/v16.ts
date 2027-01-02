import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V16 Security Logging and Error Handling (reviewed 23 Dec 2026).
// See results/index.ts.

const AUTH_TEST = "src/server/auth/auth.int.test.ts";

export const v16: RequirementResult[] = [
  {
    id: "V16.1.1",
    result: "fixed",
    note: "Kerb logs to seven places (security_events, the audit log, ai_usage, kerbie_topics and jobs in Postgres, Vercel's function logs, and the daily failure digest), each listed in one inventory with what goes in, its format, who can read it and how long it's kept.",
    evidence: [
      { kind: "doc", path: "security/logging.md", contains: "# What Kerb logs, and where" },
    ],
    finding: "F-031",
  },
  {
    id: "V16.2.1",
    result: "pass",
    note: "Security events and audit rows record when (UTC), who (user and role), what (the action and entity), the request id and a hashed IP.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains:
          "writes one event each for sign-up, sign-in and a failed sign-in, with a hashed IP and no email",
      },
    ],
  },
  {
    id: "V16.2.2",
    result: "pass",
    note: "Every timestamp is a Postgres timestamptz or an ISO string with its offset, taken from the database or Vercel's synchronised clocks.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "`created_at` (ISO, millisecond precision)",
      },
    ],
  },
  {
    id: "V16.2.3",
    result: "fixed",
    note: "Logs go only to the stores in the inventory, which says nothing else receives them.",
    evidence: [
      {
        kind: "doc",
        path: "security/logging.md",
        contains: "Nothing else receives logs: if a new store is added, it's added here.",
      },
    ],
    finding: "F-031",
  },
  {
    id: "V16.2.4",
    result: "pass",
    note: "Security and audit events are structured rows that can be queried and joined; function log lines carry a fixed prefix and an error name for searching.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/middleware.ts",
        contains: "console.error(`[authz] ${error.code}`)",
      },
    ],
  },
  {
    id: "V16.2.5",
    result: "fixed",
    note: "Logs never hold emails, addresses, chat text, keys, tokens or database URLs; an IP is stored only as a keyed hash. Better Auth's own logger used to print a failed query with its parameters, so a session lookup the database refused put the session token in the logs (found in the rotation dry run); it now prints only an error's name and codes.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/auth.int.test.ts",
        contains: "a session lookup the database refuses logs no token",
      },
      {
        kind: "test",
        path: "src/server/auth/auth-logger.test.ts",
        contains: "prints the message and an error's name and SQLSTATE, never its params or cause",
      },
      {
        kind: "test",
        path: AUTH_TEST,
        contains:
          "writes one event each for sign-up, sign-in and a failed sign-in, with a hashed IP and no email",
      },
      {
        kind: "test",
        path: "src/server/uploads/cleanup.int.test.ts",
        contains: "one failing delete doesn't stop the others, and logs no key",
      },
    ],
    finding: "F-035",
  },
  {
    id: "V16.3.1",
    result: "pass",
    note: "Every sign-up, sign-in, failed sign-in, sign-out, 2FA pass and failure, reset and session revocation is recorded, with its method.",
    evidence: [
      {
        kind: "test",
        path: AUTH_TEST,
        contains:
          "writes one event each for sign-up, sign-in and a failed sign-in, with a hashed IP and no email",
      },
      {
        kind: "test",
        path: "src/server/auth/two-factor.int.test.ts",
        contains: "a backup code stamps too, with method backup_code",
      },
    ],
  },
  {
    id: "V16.3.2",
    result: "pass",
    note: "A refused access check is logged with its code ([authz] FORBIDDEN, NOT_FOUND and so on), and staff views of customer records are written to the audit log.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/middleware.ts",
        contains: "console.error(`[authz] ${error.code}`)",
      },
      { kind: "doc", path: "plan/engineering.md", contains: "staff **views** of customer data" },
    ],
  },
  {
    id: "V16.3.3",
    result: "fixed",
    note: "The documented security events are recorded, rate-limit refusals are logged, and so is malformed input: a rejected write is logged with its action and the failing field paths, never their values, so repeated attempts to slip past validation show up.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/define.int.test.ts",
        contains: "logs a rejected write's field paths, never the values (F-032)",
      },
    ],
    finding: "F-032",
  },
  {
    id: "V16.3.4",
    result: "fixed",
    note: "Unexpected errors are logged by name and Postgres code (never the message, which can hold data), and failures of Turnstile, email, Stripe and the model are logged with the provider's own code (Resend's error name, Stripe's error type and code, the model's status), so a dead key shows as one.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/middleware.ts",
        contains: 'console.error("[server fn]", logSafeError(error))',
      },
      {
        kind: "test",
        path: "src/server/auth/errors.test.ts",
        contains: "keeps a Stripe error's type and code, never its message (F-036)",
      },
      {
        kind: "test",
        path: "src/server/email/send.test.ts",
        contains: "throws an EmailProviderError carrying Resend's error name",
      },
    ],
    finding: "F-036",
  },
  {
    id: "V16.4.1",
    result: "pass",
    note: "User text is never written to a log, so it can't inject lines; logged values are codes, names and ids.",
    evidence: [
      { kind: "code", path: "src/server/auth/errors.ts", contains: "export function logSafeError" },
    ],
  },
  {
    id: "V16.4.2",
    result: "pass",
    note: "The audit log and security events are append-only (database triggers refuse UPDATE and DELETE, and the app's role can't change the audit log), and the audit log is hash-chained with a keyed HMAC and anchored in R2, so tampering shows.",
    evidence: [
      {
        kind: "test",
        path: "src/server/db/constraints.int.test.ts",
        contains: "refuses UPDATE on every table the contract calls append-only",
      },
      {
        kind: "test",
        path: "src/server/audit/audit.int.test.ts",
        contains: "names the row after a deleted one as broken_link",
      },
      {
        kind: "scan",
        path: "security/scans/2026-12-30-audit-verify-production.txt",
        date: "2026-12-30",
      },
    ],
  },
  {
    id: "V16.4.3",
    result: "accepted",
    note: "Function logs are kept by Vercel, outside the app, and the audit chain's anchors are in R2, but logs aren't sent to a separate system that analyses them: Vercel's log drains need a paid plan. Instead a daily job emails the operator when failed jobs or failed sign-ins jump.",
    evidence: [
      {
        kind: "test",
        path: "src/server/jobs/error-digest.int.test.ts",
        contains: "queues one email to OPS_ALERT_EMAIL with the counts only",
      },
      {
        kind: "config",
        service: "vercel",
        setting: "Function logs kept by Vercel; no log drain or alerting configured",
        checked: "2026-12-23",
      },
    ],
    finding: "F-033",
  },
  {
    id: "V16.5.1",
    result: "pass",
    note: "Visitors see a friendly message; anything unexpected becomes a generic 500, and a PublicError crosses with only its code, status and message, never a stack.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/errors.test.ts",
        contains: "hides anything else behind a generic 500",
      },
      {
        kind: "code",
        path: "src/start.ts",
        contains: "serializationAdapters: [publicErrorAdapter]",
      },
    ],
  },
  {
    id: "V16.5.2",
    result: "pass",
    note: "Outside services fail gracefully: Turnstile and email have timeouts, Kerbie falls back to a second model or a friendly error and has a kill switch, and a failed email never blocks the action.",
    evidence: [
      {
        kind: "test",
        path: "src/server/security/turnstile.test.ts",
        contains: "fails on an error response",
      },
      {
        kind: "test",
        path: "src/server/email/send.test.ts",
        contains: "gives up on a provider that hangs, after 10 seconds",
      },
    ],
  },
  {
    id: "V16.5.3",
    result: "pass",
    note: "Failures close, not open: the bot check fails if Cloudflare can't be reached, the rate limiter refuses when the database errors, and a write whose audit row fails is rolled back. The one deliberate exception is the breached-password check, which lets a sign-up through if the service is down.",
    evidence: [
      {
        kind: "test",
        path: "src/server/security/turnstile.test.ts",
        contains: "fails when Cloudflare says no",
      },
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains: "an error after the update rolls back everything",
      },
    ],
  },
];
