import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V16 Security Logging and Error Handling (reviewed 23 Dec 2026).
// See results/index.ts.

const AUTH_TEST = "src/server/auth/auth.int.test.ts";

export const v16: RequirementResult[] = [
  {
    id: "V16.1.1",
    result: "fail",
    note: "Kerb logs to three places (security_events and the audit log in Postgres, and Vercel's function logs), each described in the guide, but there's no single inventory of what's logged where, in which format and for how long.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "**Errors and logs:** users see friendly messages.",
      },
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
    result: "fail",
    note: "Logs go only to the documented stores (Postgres and Vercel), but without the inventory in V16.1.1 that can't be checked against a list.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "**Errors and logs:** users see friendly messages.",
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
    result: "fail",
    note: "Kerb's own logs never hold emails, addresses, chat text, keys or database URLs; an IP is stored only as a keyed hash, and an audit failure is logged by its error name alone. But Better Auth's own error logger prints a failed query with its parameters, so when the database refuses a session lookup the session token lands in the function logs (seen in the rotation dry run).",
    evidence: [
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
      {
        kind: "doc",
        path: "security/rotation-dry-run.md",
        contains: "prints the failed query with its parameters",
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
    result: "fail",
    note: "The documented security events are recorded, and rate-limit refusals are logged, but validation failures aren't: they're returned as normal outcomes, so repeated attempts to slip past validation leave no trace.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains:
          "**Validation failures and rejections are returned, not thrown, and not logged.**",
      },
    ],
    finding: "F-032",
  },
  {
    id: "V16.3.4",
    result: "fail",
    note: "Unexpected errors are logged by name and Postgres code (never the message, which can hold data), and failures of Turnstile, email, Stripe and the model are logged. But a refused email or Stripe call is logged as a bare Error: the provider's code (Resend's validation_error, a Stripe authentication error) is in the dropped message, so a dead key can't be told from any other failure. The model's failures already log the status and request id.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/middleware.ts",
        contains: 'console.error("[server fn]", logSafeError(error))',
      },
      {
        kind: "doc",
        path: "security/rotation-dry-run.md",
        contains: "logged as a bare `Error`",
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
    result: "fail",
    note: "Function logs are kept by Vercel, outside the app, and the audit chain's anchors are in R2, but logs aren't sent to a separate system that analyses them and raises alerts.",
    evidence: [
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
