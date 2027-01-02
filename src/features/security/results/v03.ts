import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V3 Web Frontend Security (reviewed 23 Dec 2026). See results/index.ts.
export const v03: RequirementResult[] = [
  {
    id: "V3.2.1",
    result: "pass",
    note: "Uploaded files are never served from Kerb's own origin: they open through short-lived signed links on the R2 storage host, with the type checked at upload. Every Kerb response carries nosniff and a fixed Content-Type.",
    evidence: [
      { kind: "test", path: "src/server/uploads/store.test.ts", contains: "signs a 5-minute GET" },
      {
        kind: "test",
        path: "e2e/headers.spec.ts",
        contains: "carries the static security headers",
      },
    ],
  },
  {
    id: "V3.2.2",
    result: "pass",
    note: "Text is rendered by React as text nodes. Reviews, claim notes and messages are plain text, and Kerbie's Markdown has raw HTML stripped.",
    evidence: [
      {
        kind: "test",
        path: "src/features/kerbie/reply.test.ts",
        contains: "strips raw HTML and <script>",
      },
    ],
  },
  {
    id: "V3.3.1",
    result: "fail",
    note: "The session cookies are Secure with the __Secure- prefix, but Kerbie's bot-check pass cookie (kerbie_pass) is Secure, HttpOnly and SameSite=Strict without a prefix.",
    evidence: [
      {
        kind: "code",
        path: "src/server/kerbie/signing.ts",
        contains: "HttpOnly; Secure; SameSite=Strict; Path=/api/kerbie",
      },
    ],
    finding: "F-002",
  },
  {
    id: "V3.3.2",
    result: "pass",
    note: "The session cookie is SameSite=Lax, so it isn't sent on cross-site posts but survives a link from an email. Kerbie's pass cookie is SameSite=Strict.",
    evidence: [
      { kind: "code", path: "src/server/kerbie/signing.ts", contains: "SameSite=Strict" },
      { kind: "code", path: "src/server/auth/auth.ts", contains: "useSecureCookies" },
    ],
  },
  {
    id: "V3.3.3",
    result: "fail",
    note: "The session cookies use the __Secure- prefix, not the stricter __Host- prefix that also pins them to this host and path.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: 'useSecureCookies: urls.baseURL.startsWith("https://")',
      },
    ],
    finding: "F-002",
  },
  {
    id: "V3.3.4",
    result: "pass",
    note: "Session and pass cookies are HttpOnly, and the session token never appears in a response body or URL. The browser learns it's signed in from a separate, harmless hint.",
    evidence: [{ kind: "code", path: "src/server/kerbie/signing.ts", contains: "HttpOnly" }],
  },
  {
    id: "V3.4.1",
    result: "pass",
    note: "Every response carries Strict-Transport-Security with a two-year max-age, includeSubDomains and preload.",
    evidence: [
      {
        kind: "code",
        path: "src/server/security-headers.ts",
        contains: "max-age=63072000; includeSubDomains; preload",
      },
      {
        kind: "scan",
        path: "security/scans/2026-12-23-headers-production.txt",
        date: "2026-12-23",
      },
    ],
  },
  {
    id: "V3.4.2",
    result: "pass",
    note: "Kerb's own routes send no Access-Control-Allow-Origin, so other sites can't read them. Public static assets allow any origin, with no credentials. The upload bucket's CORS names that environment's origins only.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "`PUT`/`GET`/`HEAD` only from that environment's origins",
      },
      {
        kind: "scan",
        path: "security/scans/2026-12-23-zap-baseline-staging.md",
        date: "2026-12-23",
      },
    ],
  },
  {
    id: "V3.4.3",
    result: "fail",
    note: "A strict, nonce-based Content-Security-Policy on every page (default-src 'self', object-src 'none', no 'unsafe-eval', only named third parties), but base-uri is 'self' where ASVS asks for 'none'. Kerb never uses a <base> element.",
    evidence: [
      {
        kind: "test",
        path: "e2e/headers.spec.ts",
        contains: "the HTML's CSP is strict and nonce-based",
      },
      { kind: "code", path: "src/server/security-headers.ts", contains: "\"base-uri 'self'\"" },
    ],
    finding: "F-026",
  },
  {
    id: "V3.4.4",
    result: "pass",
    note: "X-Content-Type-Options: nosniff on every response, static files included.",
    evidence: [
      {
        kind: "test",
        path: "e2e/headers.spec.ts",
        contains: "carries the static security headers",
      },
    ],
  },
  {
    id: "V3.4.5",
    result: "pass",
    note: "Referrer-Policy: strict-origin-when-cross-origin on every response, so other sites see only the origin, never the path.",
    evidence: [
      {
        kind: "code",
        path: "src/server/security-headers.ts",
        contains: '"Referrer-Policy": "strict-origin-when-cross-origin"',
      },
    ],
  },
  {
    id: "V3.4.6",
    result: "pass",
    note: "Pages and API responses carry frame-ancestors 'none'; static files carry its legacy twin, X-Frame-Options: DENY.",
    evidence: [
      {
        kind: "code",
        path: "src/server/security-headers.ts",
        contains: "\"frame-ancestors 'none'\"",
      },
      { kind: "test", path: "e2e/headers.spec.ts", contains: "frame-ancestors" },
    ],
  },
  {
    id: "V3.4.7",
    result: "fail",
    note: "The CSP has no report-to or report-uri, so a violation on a visitor's browser isn't reported. The E2E suite fails on any violation, but production has no reports.",
    evidence: [
      {
        kind: "code",
        path: "src/server/security-headers.ts",
        contains: "export function contentSecurityPolicy",
      },
    ],
    finding: "F-004",
    why: "Violation reports are how an injected script on a payment page gets noticed.",
  },
  {
    id: "V3.4.8",
    result: "fail",
    note: "Pages don't send Cross-Origin-Opener-Policy, so a page Kerb opens, or one that opens Kerb, keeps a handle on its window. ZAP flagged it, with the missing Cross-Origin-Resource-Policy.",
    evidence: [
      {
        kind: "scan",
        path: "security/scans/2026-12-23-zap-baseline-staging.md",
        date: "2026-12-23",
      },
    ],
    finding: "F-003",
    why: "Window isolation is cheap hardening for pages that handle payment and account details.",
  },
  {
    id: "V3.5.1",
    result: "pass",
    note: "Cross-site requests can't act as the user: the session cookie is SameSite=Lax, so other sites' posts carry no session, and Better Auth refuses any auth request whose Origin isn't on that environment's trusted list.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: "trustedOrigins: urls.trustedOrigins",
      },
      { kind: "doc", path: "plan/engineering.md", contains: "`trustedOrigins` per environment" },
    ],
  },
  {
    id: "V3.5.2",
    result: "not-applicable",
    note: "Kerb doesn't rely on CORS preflight to protect anything; V3.5.1's cookie and origin checks do.",
    evidence: [],
  },
  {
    id: "V3.5.3",
    result: "pass",
    note: "Every write is a POST server function or API route. GET server functions only read; the one with a side effect opens a Stripe billing-portal session for the signed-in customer.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "How every protected write is declared",
      },
    ],
  },
  {
    id: "V3.5.4",
    result: "pass",
    note: "Kerb is one application on its own host. Uploaded files are served from the separate R2 storage host, and analytics go through a same-origin proxy.",
    evidence: [{ kind: "code", path: "src/server/security-headers.ts", contains: "PostHog Cloud" }],
  },
  {
    id: "V3.5.5",
    result: "not-applicable",
    note: "Kerb's own code listens for no postMessage events; Stripe's and Cloudflare's frames check their own messages.",
    evidence: [],
  },
  {
    id: "V3.7.1",
    result: "pass",
    note: "Only current web platform features: React 19 on evergreen browsers, no plugins.",
    evidence: [{ kind: "code", path: "package.json", contains: '"react": "^19' }],
  },
  {
    id: "V3.7.2",
    result: "pass",
    note: "The only automatic redirect that takes input is after sign-in, and it's allowed only to a same-site path: anything off-site, protocol-relative or with a backslash goes to the account page.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/auth-client.ts",
        contains: "export function safeRedirect",
      },
      {
        kind: "test",
        path: "src/features/auth/two-factor/gate.test.ts",
        contains: "drops an off-site redirect on the way to log in",
      },
    ],
  },
];
