import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V4 API and Web Service (reviewed 23 Dec 2026). See results/index.ts.
export const v04: RequirementResult[] = [
  {
    id: "V4.1.1",
    result: "fail",
    note: "Pages are text/html; charset=utf-8 and every response has the right type with nosniff, but JSON responses are application/json without a charset parameter.",
    evidence: [
      {
        kind: "scan",
        path: "security/scans/2026-12-23-headers-production.txt",
        date: "2026-12-23",
      },
    ],
    finding: "F-005",
  },
  {
    id: "V4.1.2",
    result: "fail",
    note: "Vercel redirects plain HTTP to HTTPS for every path, API routes included, so a machine client that starts on http:// is redirected rather than refused. HSTS preload stops browsers ever using HTTP.",
    evidence: [
      {
        kind: "config",
        service: "vercel",
        setting: "HTTP to HTTPS redirect (308) on every path, not configurable",
        checked: "2026-12-23",
      },
    ],
    finding: "F-006",
  },
  {
    id: "V4.1.3",
    result: "pass",
    note: "The client IP used for rate limits and sign-in records is read from x-vercel-forwarded-for first, which Vercel sets itself and a client can't override.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/request-info.ts",
        contains: "Vercel sets x-vercel-forwarded-for itself, so a client can't spoof it.",
      },
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: "Vercel's own header first: the client can't set it",
      },
    ],
  },
  {
    id: "V4.2.1",
    result: "pass",
    note: "HTTP framing is handled by Vercel's edge, which terminates every connection and forwards a normalised request to the app; Kerb has no proxies of its own.",
    evidence: [
      {
        kind: "config",
        service: "vercel",
        setting: "All traffic terminates at Vercel's edge network; no custom proxy",
        checked: "2026-12-23",
      },
    ],
  },
  { id: "V4.3.1", result: "not-applicable", note: "Kerb has no GraphQL API.", evidence: [] },
  { id: "V4.3.2", result: "not-applicable", note: "Kerb has no GraphQL API.", evidence: [] },
  {
    id: "V4.4.1",
    result: "not-applicable",
    note: "Kerb uses no WebSockets: Kerbie streams over an ordinary HTTPS response.",
    evidence: [],
  },
  { id: "V4.4.2", result: "not-applicable", note: "Kerb uses no WebSockets.", evidence: [] },
  { id: "V4.4.3", result: "not-applicable", note: "Kerb uses no WebSockets.", evidence: [] },
  { id: "V4.4.4", result: "not-applicable", note: "Kerb uses no WebSockets.", evidence: [] },
];
