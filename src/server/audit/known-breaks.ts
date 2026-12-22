// Rows the chain sets aside, each one a recorded incident rather than a silent repair (the audit
// log is append-only, so a row can't be re-signed). The verifier skips only a listed row's
// signature: its link to the row before is still checked, and every row after it is verified as
// usual. A row matches on its id, action and created_at together, so a row with the same id on
// another branch (dev, a preview) is never set aside.
//
// This file imports nothing: verify.ts loads it under plain Node (see verify.ts).

export interface KnownBreak {
  id: number;
  action: string;
  /** created_at as an ISO string, to the millisecond */
  createdAt: string;
  reason: string;
}

export const KNOWN_BREAKS: readonly KnownBreak[] = [
  {
    // prod
    id: 4,
    action: "staff.added",
    createdAt: "2026-12-11T19:32:31.577Z",
    reason:
      "auth:make-admin was run against prod with dev's audit keys from .env.local, so the row " +
      "is signed with dev's v1 (11 Dec 2026). Rows 1 to 3 verify with prod's key.",
  },
];
