import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V13 Configuration (reviewed 23 Dec 2026). See results/index.ts.

const PROBE = "security/scans/2026-12-23-production-probe.txt";

export const v13: RequirementResult[] = [
  {
    id: "V13.1.1",
    result: "pass",
    note: "Every service Kerb talks to is documented with what it's for and what happens when it's down: Vercel, Neon, R2, Resend, Stripe, Turnstile, Anthropic, PostHog.",
    evidence: [
      { kind: "doc", path: "plan/project-plan.md", contains: "| Email | Resend (free tier) |" },
    ],
  },
  {
    id: "V13.2.1",
    result: "pass",
    note: "Machine-to-machine calls authenticate: cron routes need the Bearer secret, Stripe and Resend webhooks are signature-checked, and the data pipeline uses its own hashed key.",
    evidence: [
      {
        kind: "test",
        path: "src/server/cron-auth.test.ts",
        contains: "accepts the Bearer secret only",
      },
      {
        kind: "test",
        path: "src/server/payments/webhook.int.test.ts",
        contains: "refuses a bad signature with 400, recording nothing",
      },
    ],
  },
  {
    id: "V13.2.2",
    result: "pass",
    note: "The app connects to Postgres as kerb_app, a role that owns nothing, can't truncate, can only read reference tables and can't change the audit log. A test fails if any table's grants drift.",
    evidence: [
      {
        kind: "test",
        path: "src/server/db/app-role.int.test.ts",
        contains: "holds exactly the expected privileges (drift check)",
      },
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "connects as `kerb_app`, a role that owns nothing and can't change `audit_log`",
      },
    ],
  },
  {
    id: "V13.2.3",
    result: "pass",
    note: "No default credentials: every database role, API key and webhook secret is generated per environment.",
    evidence: [
      {
        kind: "test",
        path: "src/server/db/app-role.int.test.ts",
        contains: "has no role attributes or memberships",
      },
    ],
  },
  {
    id: "V13.2.4",
    result: "fail",
    note: "The browser's destinations are allowlisted by the CSP, and the server only calls hosts fixed in its code, but nothing enforces an outbound allowlist for the server itself.",
    evidence: [
      { kind: "code", path: "src/server/security-headers.ts", contains: "connect-src 'self'" },
    ],
    finding: "F-028",
  },
  {
    id: "V13.2.5",
    result: "fail",
    note: "As in V13.2.4: Vercel's functions can reach any host, so the server-side allowlist is a convention in the code, not a setting.",
    evidence: [
      {
        kind: "config",
        service: "vercel",
        setting: "No egress restriction available for serverless functions on this plan",
        checked: "2026-12-23",
      },
    ],
    finding: "F-028",
  },
  {
    id: "V13.3.1",
    result: "pass",
    note: "Secrets live only in Vercel's encrypted environment variables (marked Sensitive, so they can't be read back), GitHub Actions secrets and each developer's .env.local, which git ignores. GitHub's secret scanning and push protection are on.",
    evidence: [
      {
        kind: "config",
        service: "vercel",
        setting: "Secrets stored as Sensitive environment variables, per environment",
        checked: "2026-12-23",
      },
      {
        kind: "config",
        service: "github",
        setting: "Secret scanning and push protection enabled",
        checked: "2026-12-23",
      },
    ],
  },
  {
    id: "V13.3.2",
    result: "pass",
    note: "Each environment has its own secrets, production's are separate from everything else, and the scripts refuse to sign one database's audit rows with another's keys.",
    evidence: [
      {
        kind: "code",
        path: "scripts/audit-keys-source.ts",
        contains:
          "A script that writes audit rows must sign them with the keys of the database it writes to",
      },
      { kind: "doc", path: "plan/engineering.md", contains: "one set per Neon branch" },
    ],
  },
  {
    id: "V13.4.1",
    result: "pass",
    note: "Only the build output is deployed: /.git/config, /.git/HEAD, /.env and /package.json all return 404 on production.",
    evidence: [{ kind: "scan", path: PROBE, date: "2026-12-23" }],
  },
  {
    id: "V13.4.2",
    result: "pass",
    note: "No debug modes in production: analytics debug output is development-only, stack traces never reach the browser, and errors cross as a code and message only.",
    evidence: [
      { kind: "code", path: "src/lib/analytics.ts", contains: "debug: import.meta.env.DEV" },
      {
        kind: "test",
        path: "src/server/auth/errors.test.ts",
        contains: "hides anything else behind a generic 500",
      },
    ],
  },
  {
    id: "V13.4.3",
    result: "pass",
    note: "No directory listings; ZAP's directory-browsing check passed on staging.",
    evidence: [
      {
        kind: "scan",
        path: "security/scans/2026-12-23-zap-baseline-staging.md",
        date: "2026-12-23",
      },
    ],
  },
  {
    id: "V13.4.4",
    result: "pass",
    note: "TRACE is refused on production (405).",
    evidence: [{ kind: "scan", path: PROBE, date: "2026-12-23" }],
  },
  {
    id: "V13.4.5",
    result: "pass",
    note: "No internal docs or monitoring endpoints are exposed. The public /api/kerbie/status says only whether Kerbie is on; /system is the deliberate public design-system reference; the upload test page needs a sign-in and 404s outside development.",
    evidence: [
      {
        kind: "code",
        path: "src/routes/dev.uploads.tsx",
        contains: "Never in production: getUploadsTestPage throws",
      },
      { kind: "scan", path: PROBE, date: "2026-12-23" },
    ],
  },
];
