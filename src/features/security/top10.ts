import type { Top10Entry } from "./types";

// The OWASP Top 10:2025, each risk mapped to the ASVS 5.0.0 requirements that cover it (8.1a).
// OWASP publishes no official 2025-to-ASVS 5.0 map; this one is the review's own judgement, and
// every id in it has a recorded result.

export const TOP10: readonly Top10Entry[] = [
  {
    id: "A01",
    name: "Broken Access Control",
    summary:
      "Every read and write checks access on the server, and a test suite attacks each one as nine kinds of user, customer to customer included. The server calls only fixed hosts, so there's no SSRF.",
    asvs: [
      "V8.1.1",
      "V8.2.1",
      "V8.2.2",
      "V8.2.3",
      "V8.3.1",
      "V8.3.2",
      "V3.5.1",
      "V1.3.6",
      "V13.2.4",
      "V15.3.2",
    ],
  },
  {
    id: "A02",
    name: "Security Misconfiguration",
    summary:
      "A strict nonce-based CSP, HSTS with preload and the full set of security headers on every response (Observatory A+), with no source files, debug modes or directory listings in production.",
    asvs: [
      "V3.4.1",
      "V3.4.3",
      "V3.4.4",
      "V3.4.5",
      "V3.4.6",
      "V3.3.1",
      "V13.4.1",
      "V13.4.2",
      "V13.4.3",
      "V13.4.4",
    ],
  },
  {
    id: "A03",
    name: "Software Supply Chain Failures",
    summary:
      "A pinned lockfile, Dependabot, a dependency audit in CI, CodeQL and a secret scan on every PR, GitHub Actions pinned to commits, and an SBOM.",
    asvs: ["V15.1.1", "V15.1.2", "V15.2.1", "V13.3.1"],
  },
  {
    id: "A04",
    name: "Cryptographic Failures",
    summary:
      "TLS 1.2 and 1.3 only, authenticated encryption for stored secrets, HMAC-SHA-256 for signatures and the audit chain, and scrypt for passwords.",
    asvs: [
      "V11.2.3",
      "V11.3.2",
      "V11.4.2",
      "V11.5.1",
      "V12.1.1",
      "V12.2.1",
      "V12.3.1",
      "V6.5.2",
      "V14.2.4",
    ],
  },
  {
    id: "A05",
    name: "Injection",
    summary:
      "Parameterised queries through Drizzle, React's encoding, escaped emails, no eval, and Kerbie's replies as limited Markdown with raw HTML stripped.",
    asvs: ["V1.2.1", "V1.2.2", "V1.2.4", "V1.3.2", "V1.3.5", "V1.3.11"],
  },
  {
    id: "A06",
    name: "Insecure Design",
    summary:
      "Every write is one transaction with an idempotency key and row locks, limits are enforced at the server, and uploads are checked by type and content.",
    asvs: ["V2.2.2", "V2.3.1", "V2.3.3", "V2.3.4", "V2.3.5", "V2.4.1", "V5.2.2", "V15.2.2"],
  },
  {
    id: "A07",
    name: "Authentication Failures",
    summary:
      "Breached-password checks, rate limits and lockouts, 2FA required for staff, an allowlist for sessions that still owe a code, and server-side sessions that die at once on logout.",
    asvs: [
      "V6.2.1",
      "V6.2.12",
      "V6.3.1",
      "V6.3.3",
      "V6.3.4",
      "V6.5.1",
      "V6.8.1",
      "V7.2.1",
      "V7.4.1",
    ],
  },
  {
    id: "A08",
    name: "Software or Data Integrity Failures",
    summary:
      "Kerbie's replies are signed, webhooks and cron calls are authenticated, the audit log is append-only and hash-chained with anchors, and every input is parsed by a schema.",
    asvs: ["V9.1.1", "V10.2.1", "V13.2.1", "V16.4.2", "V1.5.2"],
  },
  {
    id: "A09",
    name: "Logging and Alerting Failures",
    summary:
      "Every sign-in, failure and staff view is recorded with metadata and no personal data, in tamper-evident tables. Logs aren't yet sent to a system that raises alerts.",
    asvs: ["V16.2.1", "V16.2.5", "V16.3.1", "V16.3.2", "V16.3.3", "V16.4.2", "V16.4.3"],
  },
  {
    id: "A10",
    name: "Mishandling of Exceptional Conditions",
    summary:
      "Failures close, not open: the bot check, rate limiter and audit writes refuse on error, outside services time out gracefully, and visitors only ever see a friendly message.",
    asvs: ["V16.3.4", "V16.5.1", "V16.5.2", "V16.5.3", "V2.3.3"],
  },
];
