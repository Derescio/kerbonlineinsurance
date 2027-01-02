import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V14 Data Protection (reviewed 23 Dec 2026). See results/index.ts.
export const v14: RequirementResult[] = [
  {
    id: "V14.1.1",
    result: "fail",
    note: "Personal data is handled carefully (ids in logs, hashed IPs, masked analytics, private files), but there's no written classification of Kerb's data into protection levels.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "Logs carry ids, not personal data" },
    ],
    finding: "F-022",
  },
  {
    id: "V14.1.2",
    result: "fail",
    note: "Without the classification there's no set of protection requirements per level; the rules exist, but scattered across the guide.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "Logs carry ids, not personal data" },
    ],
    finding: "F-022",
  },
  {
    id: "V14.2.1",
    result: "fail",
    note: "Passwords, tokens and keys only travel in bodies and headers, but the quote journey carries the full postcode in its URL (/quote/car?postcode=…), so it lands in Vercel's request logs. PostHog masks it.",
    evidence: [
      {
        kind: "test",
        path: "src/features/landing/hero.browser.test.tsx",
        contains: 'expect(router.state.location.search).toEqual({ postcode: "E8 3RL" })',
      },
    ],
    finding: "F-024",
  },
  {
    id: "V14.2.2",
    result: "pass",
    note: "Only pages with no user content are CDN-cached. Account, quote, auth and Kerbie responses are private, no-store.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "Account, quote and Kerbie: `private, no-store`.",
      },
      { kind: "test", path: "e2e/auth.spec.ts", contains: "auth pages are never cached" },
    ],
  },
  {
    id: "V14.2.3",
    result: "pass",
    note: "Analytics run cookieless until the visitor accepts, go through Kerb's own proxy, mask the postcode and personal properties, and record session replay with every input and all page text masked.",
    evidence: [
      {
        kind: "test",
        path: "src/lib/mask-postcode.test.ts",
        contains: "masks the postcode in the page URL and the referrer",
      },
      {
        kind: "test",
        path: "e2e/consent.spec.ts",
        contains: "a fresh visit stores nothing for PostHog before a choice",
      },
    ],
  },
  {
    id: "V14.2.4",
    result: "fail",
    note: "Retention, logging and access rules for personal data are implemented, but Google's OAuth access and refresh tokens are stored in plain text, though Kerb never calls a Google API.",
    evidence: [
      {
        kind: "code",
        path: "src/server/db/schema/auth.ts",
        contains: 'refreshToken: text("refresh_token")',
      },
    ],
    finding: "F-025",
  },
  {
    id: "V14.3.1",
    result: "pass",
    note: "Logging out clears Kerbie's stored thread and reloads the page, so nothing from the session stays in the DOM. A thread stored for one person is dropped for anyone else.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/log-out.ts",
        contains: "Kerbie's stored thread goes with the session.",
      },
      {
        kind: "test",
        path: "src/features/kerbie/thread-store.test.ts",
        contains: "is dropped, and deleted, for anyone else",
      },
    ],
  },
  {
    id: "V14.3.2",
    result: "pass",
    note: "Every page and response with personal data sends Cache-Control: private, no-store.",
    evidence: [
      {
        kind: "code",
        path: "src/routes/account.tsx",
        contains: '"Cache-Control": "private, no-store"',
      },
    ],
  },
  {
    id: "V14.3.3",
    result: "fail",
    note: "The tab's sessionStorage holds the quote journey's answers (names, dates of birth, address) and Kerbie's thread, which can include policy numbers and prices. It goes when the tab closes or on log-out, but it's readable by any script on the page.",
    evidence: [
      {
        kind: "code",
        path: "src/features/quote/journey-store.ts",
        contains: "versioned object per product in sessionStorage",
      },
    ],
    finding: "F-023",
  },
];
