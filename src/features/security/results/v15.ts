import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V15 Secure Coding and Architecture (reviewed 23 Dec 2026). See results/index.ts.
export const v15: RequirementResult[] = [
  {
    id: "V15.1.1",
    result: "fail",
    note: "Dependabot opens update PRs and CI fails on any high or critical advisory, but no time frame is written down for fixing a vulnerable dependency.",
    evidence: [
      {
        kind: "ci",
        path: ".github/workflows/ci.yml",
        contains: "pnpm audit --prod --audit-level high",
      },
    ],
    finding: "F-029",
  },
  {
    id: "V15.1.2",
    result: "fail",
    note: "A CycloneDX SBOM of the production dependencies was made for this review, and the lockfile pins every version, but the SBOM isn't regenerated automatically.",
    evidence: [
      { kind: "scan", path: "security/scans/2026-12-23-sbom.cdx.json", date: "2026-12-23" },
    ],
    finding: "F-029",
  },
  {
    id: "V15.1.3",
    result: "pass",
    note: "The costly parts are documented with their guards: Kerbie's model calls (quota, burst limit, spend cap, timeouts), queries (10-second statement limit), uploads and imports (size caps).",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "`withTx` sets `statement_timeout` to 10 seconds",
      },
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "Kerbie messages (+ the daily spend cap)",
      },
    ],
  },
  {
    id: "V15.2.1",
    result: "fail",
    note: "No production dependency has a high or critical advisory, but two moderate ones are open (uuid inside exceljs, and semver in a build-time tool), with no stated deadline to clear them.",
    evidence: [
      { kind: "scan", path: "security/scans/2026-12-23-production-probe.txt", date: "2026-12-23" },
    ],
    finding: "F-029",
  },
  {
    id: "V15.2.2",
    result: "pass",
    note: "Costly work is bounded: rate limits on every expensive write, Kerbie's daily quota, spend cap and first-chunk timeout, a 10-second statement limit on every transaction, and size caps on every upload.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/rate-limit-rules.ts",
        contains: "export const KERBIE_BURST_RULE",
      },
      {
        kind: "test",
        path: "src/server/imports/job-finish.int.test.ts",
        contains:
          "lets the month's lock wait 30 s without the 10 s statement limit cutting it short",
      },
    ],
  },
  {
    id: "V15.2.3",
    result: "pass",
    note: "Production carries only the app: test pages 404 there, and the public /system design-system page is a deliberate reference with no data behind it.",
    evidence: [
      {
        kind: "code",
        path: "src/routes/dev.uploads.tsx",
        contains: "Never in production: getUploadsTestPage throws",
      },
    ],
  },
  {
    id: "V15.3.1",
    result: "pass",
    note: "Reads select the columns a page needs and shape them for it; internal fields such as IP hashes and internal notes never leave the server, and Kerbie's tools return trimmed DTOs.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/settings.int.test.ts",
        contains: "returns the user's 10 newest events, newest first, without the IP hash",
      },
      {
        kind: "test",
        path: "src/server/data/permissions.int.test.ts",
        contains: "keeps internal notes off the customer's claim",
      },
    ],
  },
  {
    id: "V15.3.2",
    result: "fail",
    note: "The server's own outbound call (Turnstile's verify) uses fetch's default, which follows redirects. It's a fixed Cloudflare URL, but redirects aren't refused.",
    evidence: [
      {
        kind: "code",
        path: "src/server/security/turnstile.ts",
        contains: "await deps.fetch(SITEVERIFY_URL",
      },
    ],
    finding: "F-030",
  },
  {
    id: "V15.3.3",
    result: "pass",
    note: "Mass assignment can't happen: each write reads only the fields its zod schema names, and server-only fields are set by the server alone.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "parseInput(input, raw?.input)",
      },
      {
        kind: "test",
        path: "src/server/auth/auth.int.test.ts",
        contains: "the browser can't set two_factor_verified_at",
      },
    ],
  },
  {
    id: "V15.3.4",
    result: "pass",
    note: "On Vercel the client IP comes from x-vercel-forwarded-for, which Vercel sets and a client can't override. Off Vercel the code falls back to x-forwarded-for, which only a trusted proxy may set.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/request-info.ts",
        contains: "Vercel sets x-vercel-forwarded-for itself, so a client can't spoof it.",
      },
    ],
  },
  {
    id: "V15.3.5",
    result: "pass",
    note: "TypeScript in strict mode, and every input is parsed to its exact type by zod before use, so no comparison mixes types.",
    evidence: [{ kind: "code", path: "tsconfig.json", contains: '"strict": true' }],
  },
  {
    id: "V15.3.6",
    result: "pass",
    note: "Input is never merged into existing objects: zod builds new objects holding only the keys its schema names, so a __proto__ key in a request is dropped.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "parseInput(input, raw?.input)",
      },
    ],
  },
  {
    id: "V15.3.7",
    result: "pass",
    note: "Writes take a JSON body only, never query parameters, and page search parameters are parsed by each route's schema, so a repeated parameter can't change a write.",
    evidence: [
      {
        kind: "test",
        path: "src/server/kerbie/request.test.ts",
        contains: "unknown top-level and message fields are refused",
      },
    ],
  },
];
