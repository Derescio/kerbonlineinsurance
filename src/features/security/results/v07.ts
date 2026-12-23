import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V7 Session Management (reviewed 23 Dec 2026). See results/index.ts.
export const v07: RequirementResult[] = [
  {
    id: "V7.1.1",
    result: "fail",
    note: "Sessions last 7 days and are refreshed by use, and staff actions need a 2FA code from the last 2 hours. That's documented, but no absolute lifetime is set, so a session used every few days never ends on its own.",
    evidence: [{ kind: "doc", path: "plan/engineering.md", contains: "- **Sessions:**" }],
    finding: "F-017",
  },
  {
    id: "V7.1.2",
    result: "fail",
    note: "Any number of parallel sessions is allowed, and the documentation doesn't say so or what happens with many.",
    evidence: [{ kind: "doc", path: "plan/engineering.md", contains: "- **Sessions:**" }],
    finding: "F-017",
  },
  {
    id: "V7.1.3",
    result: "pass",
    note: "Google sign-in only ever creates an ordinary Kerb session: Kerb keeps no session with Google and calls no Google API afterwards, and the guide says so.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "a Google sign-in only creates an ordinary Kerb session",
      },
    ],
  },
  {
    id: "V7.2.1",
    result: "pass",
    note: "Every request's session is looked up in the database on the server, with Better Auth's cookie cache bypassed, so a deleted session stops working at once.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/actor.ts",
        contains: "query: { disableCookieCache: true }",
      },
    ],
  },
  {
    id: "V7.2.2",
    result: "pass",
    note: "Sessions are random reference tokens created per sign-in and stored server-side, never a static key.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/auth.int.test.ts",
        contains: "googleSession's cookie is a real signed session for that user",
      },
    ],
  },
  {
    id: "V7.2.3",
    result: "pass",
    note: "Better Auth makes each session token with Web Crypto's secure random generator, 32 characters long, and signs the cookie.",
    evidence: [
      {
        kind: "test",
        path: "src/server/auth/auth.int.test.ts",
        contains: "signs up, signs in and turns on 2FA against the generated tables",
      },
    ],
  },
  {
    id: "V7.2.4",
    result: "fail",
    note: "Signing in always makes a new session, and a password change replaces it. But the step-up “Confirm it's you” code marks the existing session as fresh rather than issuing a new token.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains:
          'a signed-in code (the Google challenge, the "Confirm it\'s you" dialog) stamps the same session',
      },
    ],
    finding: "F-019",
  },
  {
    id: "V7.3.1",
    result: "pass",
    note: "A session ends after 7 days without use. Staff actions also need a 2FA code from the last 2 hours, and a Google-only account changing 2FA needs a session under 10 minutes old.",
    evidence: [
      { kind: "code", path: "src/server/auth/auth.ts", contains: "expiresIn: 7 * DAY" },
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "`requireFresh(actor)` wants a code within 2 hours",
      },
    ],
  },
  {
    id: "V7.3.2",
    result: "fail",
    note: "There's no absolute maximum: each day of use pushes the 7-day expiry on.",
    evidence: [{ kind: "code", path: "src/server/auth/auth.ts", contains: "updateAge: DAY" }],
    finding: "F-017",
  },
  {
    id: "V7.4.1",
    result: "pass",
    note: "Logging out deletes the session row, and every read checks the database, so a copied cookie is dead straight away, cached copy included.",
    evidence: [
      { kind: "test", path: "src/server/auth/auth.int.test.ts", contains: "records a sign-out" },
      {
        kind: "test",
        path: "src/server/auth/two-factor.int.test.ts",
        contains: "an owing session's cached cookie still owes a code after its row is gone",
      },
    ],
  },
  {
    id: "V7.4.2",
    result: "pass",
    note: "Deactivating a staff member deletes every one of their sessions, and deleting an account deletes its sessions with it.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/staff-admin.int.test.ts",
        contains:
          "ends every session, returns only open claims with a bumped version and a note, and audits",
      },
      {
        kind: "test",
        path: "src/server/account/account.int.test.ts",
        contains:
          "deletes an account that abandoned a checkout (expired or refunded), its sessions with it",
      },
    ],
  },
  {
    id: "V7.4.3",
    result: "pass",
    note: "A password change or reset ends every other session automatically, and Settings has “Sign out everywhere” after any change to 2FA.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "**Password change:** our before hook forces `revokeOtherSessions: true`",
      },
      {
        kind: "test",
        path: "src/features/account/settings.browser.test.tsx",
        contains: "signs out everywhere after confirming, then goes to log in",
      },
    ],
  },
  {
    id: "V7.4.4",
    result: "pass",
    note: "Every signed-in page has Log out in the account menu.",
    evidence: [
      { kind: "code", path: "src/features/account/AccountShell.tsx", contains: 'label: "Log out"' },
    ],
  },
  {
    id: "V7.4.5",
    result: "fail",
    note: "An admin can deactivate staff, which ends their access at once, but there's no way for an admin to end a customer's sessions, or everyone's.",
    evidence: [
      { kind: "code", path: "src/server/auth/sessions.ts", contains: "signOutEverywhere" },
    ],
    finding: "F-018",
  },
  {
    id: "V7.5.1",
    result: "pass",
    note: "The email address can't be changed in the app, and the phone number isn't used to sign in or recover an account. Turning 2FA off or making new backup codes needs the password, or a session under 10 minutes old for a Google-only account.",
    evidence: [
      {
        kind: "test",
        path: "src/features/account/settings.browser.test.tsx",
        contains: "turns it off with the password, showing Off at once",
      },
    ],
  },
  {
    id: "V7.5.2",
    result: "fail",
    note: "Customers can end all their sessions with “Sign out everywhere”, but can't see a list of their active sessions or end just one.",
    evidence: [
      {
        kind: "test",
        path: "src/features/account/settings.browser.test.tsx",
        contains: "describes the sign out everywhere dialog",
      },
    ],
    finding: "F-018",
  },
  {
    id: "V7.6.1",
    result: "pass",
    note: "A Kerb session's lifetime doesn't depend on Google: logging out of Kerb ends the Kerb session, and a Google sign-in always asks which account.",
    evidence: [
      { kind: "code", path: "src/server/auth/auth.ts", contains: 'prompt: "select_account"' },
    ],
  },
  {
    id: "V7.6.2",
    result: "pass",
    note: "A session is only made by the user's own action: the log-in form or pressing Continue with Google. Google is always asked to show its account chooser.",
    evidence: [
      { kind: "code", path: "src/server/auth/auth.ts", contains: 'prompt: "select_account"' },
    ],
  },
];
