import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V12 Secure Communication (reviewed 23 Dec 2026). See results/index.ts.

const TLS_SCAN = "security/scans/2026-12-23-tls-production.txt";

export const v12: RequirementResult[] = [
  {
    id: "V12.1.1",
    result: "pass",
    note: "Production accepts TLS 1.3 and 1.2 only; the server refuses TLS 1.0 and 1.1.",
    evidence: [{ kind: "scan", path: TLS_SCAN, date: "2026-12-23" }],
  },
  {
    id: "V12.1.2",
    result: "pass",
    note: "Vercel's edge negotiates forward-secret AEAD suites (TLS_AES_128_GCM_SHA256 on 1.3, ECDHE-RSA-AES128-GCM-SHA256 on 1.2). The suite list is Vercel's, not configurable per project.",
    evidence: [
      { kind: "scan", path: TLS_SCAN, date: "2026-12-23" },
      {
        kind: "config",
        service: "vercel",
        setting: "TLS termination and cipher suites managed by Vercel's edge",
        checked: "2026-12-23",
      },
    ],
  },
  {
    id: "V12.1.3",
    result: "not-applicable",
    note: "Kerb uses no mTLS client certificates.",
    evidence: [],
  },
  {
    id: "V12.2.1",
    result: "pass",
    note: "Every connection to Kerb is HTTPS, and HSTS with preload stops browsers falling back to plain HTTP.",
    evidence: [
      {
        kind: "test",
        path: "e2e/headers.spec.ts",
        contains: "carries the static security headers",
      },
      {
        kind: "scan",
        path: "security/scans/2026-12-23-observatory-production.json",
        date: "2026-12-23",
      },
    ],
  },
  {
    id: "V12.2.2",
    result: "pass",
    note: "The certificate is publicly trusted, issued by Google Trust Services for *.vercel.app and renewed by Vercel.",
    evidence: [{ kind: "scan", path: TLS_SCAN, date: "2026-12-23" }],
  },
  {
    id: "V12.3.1",
    result: "pass",
    note: "Every outbound connection is encrypted: Postgres with sslmode=verify-full, and HTTPS to Stripe, Resend, Anthropic, Cloudflare (R2, Turnstile) and PostHog.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "Both with `sslmode=verify-full`." },
      { kind: "code", path: "src/server/security/turnstile.ts", contains: "SITEVERIFY_URL" },
    ],
  },
  {
    id: "V12.3.2",
    result: "pass",
    note: "TLS clients check certificates: Node's defaults are left on everywhere, and the database connection verifies the server's certificate and host name (verify-full).",
    evidence: [{ kind: "doc", path: ".env.example", contains: "Use sslmode=verify-full in both." }],
  },
  {
    id: "V12.3.3",
    result: "not-applicable",
    note: "Kerb has no internal HTTP services: it's one serverless application calling managed services over the internet, covered by V12.3.1.",
    evidence: [],
  },
  {
    id: "V12.3.4",
    result: "not-applicable",
    note: "No internal services, so no internal certificates.",
    evidence: [],
  },
];
