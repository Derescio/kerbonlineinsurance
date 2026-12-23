import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V8 Authorization (reviewed 23 Dec 2026). See results/index.ts.

const SUITE = "src/server/data/permissions.int.test.ts";

export const v08: RequirementResult[] = [
  {
    id: "V8.1.1",
    result: "pass",
    note: "The roles, the permissions each one holds and what each permission allows are documented in one table, with the rule that a customer's records are theirs alone and that staff can't act on their own.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "### Roles and permissions" },
      {
        kind: "code",
        path: "src/server/auth/permissions.ts",
        contains: "The only place roles are mapped to permissions.",
      },
    ],
  },
  {
    id: "V8.1.2",
    result: "pass",
    note: "Field-level rules are documented: internal claim notes are staff-only, audit rows hold ids rather than personal data, and the browser can never set fields such as the 2FA stamp.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "see every claim (except your own) with internal notes",
      },
    ],
  },
  {
    id: "V8.2.1",
    result: "pass",
    note: "Every protected read declares its access, and the permission suite attacks each one as nine kinds of user (guest, two customers, handler, admin, deactivated, admin-customer, roleless staff, handler with no customer row). A read missing from the suite fails it.",
    evidence: [
      { kind: "test", path: SUITE, contains: 'describe("access from the map"' },
      {
        kind: "test",
        path: SUITE,
        contains: "is exported from index.ts, declares access and has a case",
      },
    ],
  },
  {
    id: "V8.2.2",
    result: "pass",
    note: "Another customer's policy, claim, draft, file, notification or review is not found, for every read and every write, and a refused write changes nothing. Policy changes, renewals and Kerbie's tools refuse another customer's records the same way.",
    evidence: [
      {
        kind: "test",
        path: SUITE,
        contains: "as customer B on A's record is NOT_FOUND and changes nothing",
      },
      {
        kind: "test",
        path: SUITE,
        contains: "has a cross-account case, or a reason it needs none",
      },
      {
        kind: "test",
        path: "src/server/policy-changes/change.int.test.ts",
        contains: "treats another customer's policy as not found",
      },
      {
        kind: "test",
        path: "src/server/kerbie/tools/tools.int.test.ts",
        contains: "each tool returns only the signed-in customer's rows",
      },
    ],
  },
  {
    id: "V8.2.3",
    result: "pass",
    note: "Customers never see internal claim notes, server-only fields such as the 2FA stamp can't be set from the browser, and each write reads only the fields its zod schema names: zod drops any others before the write runs.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/permissions.int.test.ts",
        contains: "keeps internal notes off the customer's claim",
      },
      {
        kind: "test",
        path: "src/server/auth/auth.int.test.ts",
        contains: "the browser can't set two_factor_verified_at",
      },
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "parseInput(input, raw?.input)",
      },
    ],
  },
  {
    id: "V8.3.1",
    result: "pass",
    note: "Access is decided on the server, in middleware and the data functions, before any input is read. The browser hides what a user can't do, but nothing depends on it.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "### Enforcement: four layers, one rule set",
      },
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: 'access === "signed_in" ? requireUser(actor) : requirePermission(actor, access)',
      },
    ],
  },
  {
    id: "V8.3.2",
    result: "pass",
    note: "Changes to access apply on the next request: roles and deactivation are read from the database every time, with the session cookie cache bypassed.",
    evidence: [
      {
        kind: "test",
        path: "src/features/staff/access.int.test.ts",
        contains: "treats a deactivated handler as a customer",
      },
      {
        kind: "code",
        path: "src/server/auth/actor.ts",
        contains: "query: { disableCookieCache: true }",
      },
    ],
    why: "Removing a claims handler's access has to work at once, not when their session expires.",
  },
  {
    id: "V8.3.3",
    result: "pass",
    note: "Kerbie acts with the signed-in customer's own access: its tools run the same data functions with the customer's actor, so it can never see or change more than they can.",
    evidence: [
      {
        kind: "test",
        path: "src/server/kerbie/tools/tools.int.test.ts",
        contains: "each tool returns only the signed-in customer's rows",
      },
    ],
    why: "An AI assistant acting on an account must never hold more access than the customer it acts for.",
  },
  {
    id: "V8.4.1",
    result: "not-applicable",
    note: "Kerb is a single-tenant application: one insurer, its staff and its customers.",
    evidence: [],
  },
];
