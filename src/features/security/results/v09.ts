import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V9 Self-contained Tokens (reviewed 23 Dec 2026). See results/index.ts.
// Kerb's self-contained tokens are Kerbie's signed replies and its bot-check pass: HMAC-SHA-256,
// one key per purpose derived with HKDF. Sessions are reference tokens (V7).

const SIGNING_TEST = "src/server/kerbie/signing.test.ts";

export const v09: RequirementResult[] = [
  {
    id: "V9.1.1",
    result: "pass",
    note: "Kerbie's replies and pass cookie are checked against their HMAC before anything in them is trusted; a reply the server didn't sign is refused.",
    evidence: [
      { kind: "test", path: SIGNING_TEST, contains: "changed text fails" },
      {
        kind: "test",
        path: "src/server/kerbie/request.test.ts",
        contains: "an unsigned or tampered assistant message is refused",
      },
    ],
  },
  {
    id: "V9.1.2",
    result: "pass",
    note: "The algorithm is fixed in the code (HMAC-SHA-256); nothing in the token chooses it.",
    evidence: [
      {
        kind: "code",
        path: "src/server/kerbie/signing.ts",
        contains: '{ name: "HMAC", hash: "SHA-256", length: 256 }',
      },
    ],
  },
  {
    id: "V9.1.3",
    result: "pass",
    note: "The keys come from the server's own secret through HKDF, one per purpose; a token can't name its own key.",
    evidence: [
      {
        kind: "code",
        path: "src/server/kerbie/signing.ts",
        contains: "info: encoder.encode(`kerb:kerbie:${purpose}:v1`)",
      },
      { kind: "test", path: SIGNING_TEST, contains: "keys differ when BETTER_AUTH_SECRET differs" },
    ],
  },
  {
    id: "V9.2.1",
    result: "pass",
    note: "A signed reply is accepted for 2 hours and a pass for 2 hours; the time is inside the signature, so it can't be moved.",
    evidence: [
      { kind: "test", path: SIGNING_TEST, contains: "an at older than 2 hours fails" },
      {
        kind: "test",
        path: SIGNING_TEST,
        contains: "a moved at fails, so an old reply can't be made young",
      },
    ],
  },
  {
    id: "V9.2.2",
    result: "pass",
    note: "Each purpose has its own key, so a pass can't be used as a reply signature or the other way round.",
    evidence: [
      {
        kind: "test",
        path: SIGNING_TEST,
        contains:
          "a pass doesn't verify as a reply signature, and a reply signature doesn't verify as a pass",
      },
    ],
  },
  {
    id: "V9.2.3",
    result: "pass",
    note: "The tokens are only ever issued and checked by Kerb's own chat route, and the pass cookie is scoped to /api/kerbie.",
    evidence: [
      {
        kind: "test",
        path: SIGNING_TEST,
        contains:
          "passCookie sets HttpOnly, Secure, SameSite=Strict, Path=/api/kerbie and Max-Age=7200",
      },
    ],
  },
  {
    id: "V9.2.4",
    result: "not-applicable",
    note: "Kerb issues tokens to one audience only, itself.",
    evidence: [],
  },
];
