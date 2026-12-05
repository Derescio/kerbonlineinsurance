import type { AuditLastCheck, AuditPage, AuditPerson, AuditRow } from "../types";

// The audit log as the frames draw it (6.8c; 349:12471 and 349:13132)

const row = (over: Partial<AuditRow> & Pick<AuditRow, "id">): AuditRow => ({
  createdAt: new Date("2026-12-04T14:02:31Z"),
  actor: { kind: "system", userId: null, label: "System" },
  roleLabel: null,
  action: "policy.renewal_offered",
  description: "Next year's price was worked out and sent to the customer",
  entityType: "policy",
  entityId: "p_2c91a0000",
  changes: null,
  reason: null,
  requestId: null,
  ...over,
});

export const PRIYA_ID = "71a2c8d9-942b-4c60-b197-000000000002";
export const CUSTOMER_ID = "51b8a9c0-0000-4000-8000-000000000009";

export const rows: AuditRow[] = [
  row({
    id: 893,
    actor: { kind: "staff", userId: PRIYA_ID, label: "Priya Shah (H-002)" },
    roleLabel: "Admin, Claims handler",
    action: "staff.roles_changed",
    description: "An admin added or removed a staff member's roles",
    entityType: "user",
    entityId: PRIYA_ID,
    changes: { added: ["admin"], removed: [], status: { from: "pending", to: "rejected" } },
    reason: "Cover for the weekend shift",
    requestId: "req_c4ef8a17",
  }),
  row({
    id: 891,
    createdAt: new Date("2026-12-04T13:52:14Z"),
    actor: { kind: "customer", userId: CUSTOMER_ID, label: "Customer" },
    roleLabel: "Customer",
    action: "claim.submitted",
    description: "A customer submitted a claim",
    entityType: "claim",
    entityId: "c52b8f40-1111",
  }),
  row({ id: 890, createdAt: new Date("2026-12-04T13:40:02Z") }),
];

export const firstPage: AuditPage = { rows, newer: null, older: 890 };
export const emptyPage: AuditPage = { rows: [], newer: null, older: null };

export const people: AuditPerson[] = [
  { userId: "lee", kind: "staff", label: "Lee Wong (H-007)", deactivated: true },
  { userId: PRIYA_ID, kind: "staff", label: "Priya Shah (H-002)", deactivated: false },
  { userId: "rosa", kind: "staff", label: "Rosa Alvarez (H-001)", deactivated: false },
];

export const lastCheck: AuditLastCheck = {
  at: new Date("2026-12-04T14:05:00Z"),
  byLabel: "Rosa Alvarez (H-001)",
  ok: true,
};
