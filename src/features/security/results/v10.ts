import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V10 OAuth and OIDC (reviewed 23 Dec 2026). See results/index.ts.
// Kerb is only an OAuth client (Google sign-in through Better Auth). It is neither a resource
// server, an authorization server nor an OpenID Provider, so those sections don't apply.

const NOT_RS = "Kerb isn't an OAuth resource server: no API of Kerb's accepts OAuth access tokens.";
const NOT_AS =
  "Kerb isn't an OAuth authorization server or OpenID Provider; it only signs people in with Google.";

export const v10: RequirementResult[] = [
  {
    id: "V10.1.1",
    result: "pass",
    note: "Google's tokens stay on the server: the browser only ever holds Kerb's own session cookie.",
    evidence: [
      { kind: "code", path: "src/server/auth/auth.ts", contains: "clientId: env.GOOGLE_CLIENT_ID" },
    ],
  },
  {
    id: "V10.1.2",
    result: "pass",
    note: "Better Auth accepts a code only for a flow it started: the state it stored and the PKCE verifier must match, and it won't start a Google flow without a verifier.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/google-pkce.test.ts",
        contains: "refuses to start without a PKCE code verifier",
      },
    ],
  },
  {
    id: "V10.2.1",
    result: "pass",
    note: "The code flow is protected against forgery by a one-time state value and a S256 PKCE challenge.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/google-pkce.test.ts",
        contains: "sends the state and a S256 PKCE challenge with the code flow",
      },
    ],
  },
  {
    id: "V10.2.2",
    result: "not-applicable",
    note: "Kerb talks to one authorization server only (Google), so a mix-up between servers can't happen.",
    evidence: [],
  },
  { id: "V10.3.1", result: "not-applicable", note: NOT_RS, evidence: [] },
  { id: "V10.3.2", result: "not-applicable", note: NOT_RS, evidence: [] },
  { id: "V10.3.3", result: "not-applicable", note: NOT_RS, evidence: [] },
  { id: "V10.3.4", result: "not-applicable", note: NOT_RS, evidence: [] },
  { id: "V10.4.1", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.2", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.3", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.4", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.5", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.6", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.7", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.8", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.9", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.10", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.4.11", result: "not-applicable", note: NOT_AS, evidence: [] },
  {
    id: "V10.5.1",
    result: "pass",
    note: "Kerb sends no nonce and relies on the code flow instead: the ID token comes straight from Google's token endpoint over TLS, in exchange for a one-time code bound to this browser's PKCE verifier, so a token can't be replayed into Kerb from elsewhere.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/google-pkce.test.ts",
        contains: "sends the state and a S256 PKCE challenge with the code flow",
      },
    ],
  },
  {
    id: "V10.5.2",
    result: "pass",
    note: "A Google account is identified by Google's stable subject id, stored on the linked account row, not by its email.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/auth.int.test.ts",
        contains: "refuses to merge into an account whose email is verified",
      },
    ],
  },
  {
    id: "V10.5.3",
    result: "pass",
    note: "Google's endpoints are fixed in Better Auth's Google provider; Kerb never reads server metadata it was handed.",
    evidence: [
      { kind: "code", path: "src/server/auth/auth.ts", contains: "clientId: env.GOOGLE_CLIENT_ID" },
    ],
  },
  {
    id: "V10.5.4",
    result: "pass",
    note: "The token is requested with Kerb's own client id and secret, so Google only issues it for Kerb's client.",
    evidence: [
      { kind: "code", path: "src/server/auth/auth.ts", contains: "clientId: env.GOOGLE_CLIENT_ID" },
    ],
  },
  {
    id: "V10.5.5",
    result: "not-applicable",
    note: "Kerb doesn't use OIDC back-channel logout.",
    evidence: [],
  },
  { id: "V10.6.1", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.6.2", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.7.1", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.7.2", result: "not-applicable", note: NOT_AS, evidence: [] },
  { id: "V10.7.3", result: "not-applicable", note: NOT_AS, evidence: [] },
];
