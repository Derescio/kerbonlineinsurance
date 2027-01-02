import type { Incident } from "./types";

// Real security incidents on Kerb's own environments, recorded rather than repaired (8.1a)
export const INCIDENTS: readonly Incident[] = [
  {
    id: "I-001",
    title: "An audit row on production signed with development's key",
    date: "2026-12-11",
    what: "An admin script that adds a staff member was run against the production database with development's audit keys, so production's audit row 4 (staff.added) was signed with the wrong key.",
    caught: "The audit verifier reported the row's signature as invalid, as it's built to.",
    contained:
      "The row is recorded as a known exception, matched on its id, action and time. Its link to the row before is still checked, and every row after it verifies normally. Nothing was rewritten: re-signing it is exactly the tampering the chain exists to catch.",
    prevented:
      "The scripts that write audit rows now refuse when development's keys would sign another database.",
    evidence: [
      {
        kind: "code",
        path: "src/server/audit/known-breaks.ts",
        contains:
          "Rows the chain sets aside, each one a recorded incident rather than a silent repair",
      },
      {
        kind: "code",
        path: "scripts/audit-keys-source.ts",
        contains:
          "A script that writes audit rows must sign them with the keys of the database it writes to",
      },
    ],
  },
];
