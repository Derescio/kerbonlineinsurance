import type { StaffListing, StaffMember } from "../types";

// The staff page's sample data (6.8b brief; frames 344:14651 and 344:15018)

export const rosa: StaffMember = {
  userId: "u-rosa",
  displayName: "Rosa Alvarez",
  staffCode: "H-001",
  email: "rosa.alvarez@kerb.example",
  roles: ["admin"],
  startedAt: new Date("2026-10-12T09:00:00Z"),
  deactivatedAt: null,
  isYou: true,
};

export const priya: StaffMember = {
  userId: "u-priya",
  displayName: "Priya Shah",
  staffCode: "H-002",
  email: "priya.shah@kerb.example",
  roles: ["admin", "claims_handler"],
  startedAt: new Date("2026-10-14T09:00:00Z"),
  deactivatedAt: null,
  isYou: false,
};

export const sam: StaffMember = {
  userId: "u-sam",
  displayName: "Sam Patel",
  staffCode: "H-004",
  email: "sam.patel@kerb.example",
  roles: ["claims_handler"],
  startedAt: new Date("2026-12-03T09:00:00Z"),
  deactivatedAt: null,
  isYou: false,
};

export const lee: StaffMember = {
  userId: "u-lee",
  displayName: "Lee Wong",
  staffCode: "H-007",
  email: "lee.wong@kerb.example",
  roles: ["claims_handler"],
  startedAt: new Date("2026-11-02T09:00:00Z"),
  deactivatedAt: new Date("2026-12-01T09:00:00Z"),
  isYou: false,
};

export const activeListing: StaffListing = {
  members: [priya, rosa, sam],
  counts: { active: 3, deactivated: 1 },
};

export const deactivatedListing: StaffListing = {
  members: [lee],
  counts: { active: 3, deactivated: 1 },
};
