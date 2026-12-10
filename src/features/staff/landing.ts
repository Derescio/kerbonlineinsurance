import type { StaffConsoleData } from "./types";

// Where /staff lands (6.12, decision 3): the first tool the person can open, in nav order, so a
// data uploader lands on Imports rather than on Claims' no-access card. With no tool at all it's
// Claims, whose page says so.

const ORDER: readonly [keyof StaffConsoleData["nav"], string][] = [
  ["claims", "/staff/claims"],
  ["referrals", "/staff/referrals"],
  ["imports", "/staff/imports"],
  ["reviews", "/admin/reviews"],
  ["staff", "/admin/users"],
  ["audit", "/admin/audit"],
];

export function firstStaffPath(nav: StaffConsoleData["nav"]): string {
  return ORDER.find(([tool]) => nav[tool] !== null)?.[1] ?? "/staff/claims";
}
