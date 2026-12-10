import type { StaffConsoleData } from "./types";

// The console as an admin and as a claims handler see it (6.8, frames 338:11040 and 338:14243)

export const adminConsole: StaffConsoleData = {
  displayName: "Rosa Alvarez",
  initials: "RA",
  roleLabel: "Admin",
  nav: {
    claims: { unassigned: 7, canAssign: true },
    referrals: { waiting: 5 },
    reviews: { pending: 12 },
    imports: {},
    staff: {},
    audit: {},
  },
};

export const handlerConsole: StaffConsoleData = {
  displayName: "Sam Patel",
  initials: "SP",
  roleLabel: "Claims handler",
  nav: {
    claims: { unassigned: 7, canAssign: false },
    referrals: { waiting: 5 },
    reviews: null,
    imports: null,
    staff: null,
    audit: null,
  },
};

/** Wednesday 2 December 2026, 09:00 in London */
export const NOW = Date.parse("2026-12-02T09:00:00Z");

/** Staff who may use none of the built tools */
export const noToolsConsole: StaffConsoleData = {
  ...handlerConsole,
  nav: { claims: null, referrals: null, imports: null, reviews: null, staff: null, audit: null },
};

/** A data uploader (6.12): Imports only (frame 393:27502) */
export const uploaderConsole: StaffConsoleData = {
  displayName: "Nadia Brooks",
  initials: "NB",
  roleLabel: "Data uploader",
  nav: { claims: null, referrals: null, imports: {}, reviews: null, staff: null, audit: null },
};
