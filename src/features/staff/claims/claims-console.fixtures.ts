import type {
  AssignableHandler,
  ClaimActions,
  StaffClaimPage,
  StaffClaimRow,
  StaffClaimView,
} from "./types";

// The brief's sample data (6.10, 10-figma-brief.md)

/** Sunday 6 December 2026, 12:00 in London */
export const NOW = Date.parse("2026-12-06T12:00:00Z");

const row = (over: Partial<StaffClaimRow> & Pick<StaffClaimRow, "reference">): StaffClaimRow => ({
  id: over.reference,
  product: "car",
  incidentType: "collision",
  policyLine: "KR24 BXL · Volkswagen Golf",
  customerName: "Jane Carter",
  status: "received",
  handler: null,
  submittedAt: new Date("2026-12-01T09:12:00Z"),
  newMessage: false,
  newFiles: false,
  ...over,
});

export const unassignedPage: StaffClaimPage = {
  rows: [
    row({ reference: "KRB-C-00038" }),
    row({
      reference: "KRB-C-00040",
      product: "home",
      incidentType: "escape_of_water",
      policyLine: "14 Alder Road · Leeds",
      customerName: "Tom Okafor",
      submittedAt: new Date("2026-12-02T17:40:00Z"),
      newFiles: true,
    }),
    row({
      reference: "KRB-C-00041",
      incidentType: "glass",
      policyLine: "LM19 KDT · Ford Focus",
      customerName: "Aisha Khan",
      status: "assessing",
      submittedAt: new Date("2026-12-03T08:05:00Z"),
      newMessage: true,
    }),
    row({
      reference: "KRB-C-00044",
      incidentType: "theft",
      policyLine: "PX70 HJN · Kia Sportage",
      customerName: "Oliver Brown",
      submittedAt: new Date("2026-12-05T19:55:00Z"),
    }),
  ],
  next: null,
};

export const minePage: StaffClaimPage = {
  rows: [
    row({
      reference: "KRB-C-00042",
      policyLine: "YB21 RWO · Toyota Yaris",
      customerName: "Daniel Hughes",
      status: "assessing",
      handler: { name: "Sam Patel", code: "H-004" },
      submittedAt: new Date("2026-12-03T14:02:00Z"),
      newMessage: true,
    }),
  ],
  next: null,
};

export const handlers: AssignableHandler[] = [
  { userId: "u1", name: "Rosa Alvarez", code: "H-001", openClaims: 0 },
  { userId: "u2", name: "Priya Shah", code: "H-002", openClaims: 3 },
  { userId: "u4", name: "Sam Patel", code: "H-004", openClaims: 2 },
  { userId: "u7", name: "Lee Wong", code: "H-007", openClaims: 5 },
];

const ok = <T>(data: T) => Promise.resolve({ ok: true as const, data });

export function fakeActions(over: Partial<ClaimActions> = {}): ClaimActions {
  const written = { claimId: "c", status: "assessing" as const, version: 2 };
  return {
    loadMore: () => Promise.resolve({ rows: [], next: null }),
    assign: () => ok(written),
    reassign: () => ok(written),
    move: () => ok(written),
    saveSettlement: () => ok({ ...written, status: "approved" as const }),
    markPaid: () => ok({ ...written, status: "settled" as const }),
    reply: () => ok({ messageId: "m" }),
    note: () => ok({ eventId: 1 }),
    fileUrl: () => Promise.resolve({ url: "https://example.com/photo.webp" }),
    handlers: () => Promise.resolve(handlers),
    ...over,
  };
}

/** KRB-C-00042, being assessed, held by Sam (frame 367:17286) */
export const assessingClaim: StaffClaimView = {
  id: "c42",
  reference: "KRB-C-00042",
  version: 3,
  status: "assessing",
  product: "car",
  submittedAt: new Date("2026-12-03T14:02:00Z"),
  handler: { name: "Sam Patel", code: "H-004", userId: "u4" },
  isMine: true,
  handlerDeactivated: false,
  customer: {
    name: "Daniel Hughes",
    firstName: "Daniel",
    email: "daniel.hughes@example.com",
    mobile: "07700 900123",
  },
  policy: {
    reference: "KRB-P-01187",
    coverLevel: "comprehensive",
    policyLine: "YB21 RWO · Toyota Yaris",
    startsOn: "2026-03-12",
    endsOn: "2027-03-11",
    compulsoryExcessPence: 25_000,
    voluntaryExcessPence: 10_000,
  },
  details: {
    incidentType: "collision",
    incidentAt: new Date("2026-12-02T18:40:00Z"),
    location: "Junction of Park Street and Queen’s Road, Bristol",
    description:
      "I was waiting at the lights when the car behind didn’t stop and went into the back of me.\nThe boot won’t close properly.",
    chips: {
      rearEnded: true,
      otherVehicleInvolved: true,
      injuries: false,
      someoneElseResponsible: false,
      homeUninhabitable: false,
      emergencyRepairsDone: false,
    },
    policeAttended: false,
    policeReference: null,
    thirdParties: [
      {
        name: "Mark Ellis",
        registration: "AB18 CDE",
        insurerName: "Admiral",
        policyNumber: "ADM-4471920",
        phone: "07700 900456",
      },
    ],
  },
  files: [
    { id: "f1", kind: "claim_photo", mime: "image/webp", thumbUrl: "data:,", addedOn: null },
    {
      id: "f2",
      kind: "claim_photo",
      mime: "image/webp",
      thumbUrl: "data:,",
      addedOn: "2026-12-04",
    },
    { id: "f3", kind: "claim_document", mime: "application/pdf", thumbUrl: null, addedOn: null },
  ],
  settlement: null,
  timeline: [
    {
      kind: "message",
      id: "m2",
      from: "customer",
      by: null,
      body: "Hi, the garage can take the car on <b>Monday</b>. Is that ok?",
      at: new Date("2026-12-05T11:20:00Z"),
    },
    {
      kind: "event",
      id: "e5",
      type: "note",
      visibility: "internal",
      fromStatus: null,
      toStatus: null,
      note: "Third party’s insurer contacted, waiting on liability.",
      reason: null,
      by: { name: "Sam Patel", code: "H-004" },
      at: new Date("2026-12-04T16:02:00Z"),
    },
    {
      kind: "message",
      id: "m1",
      from: "staff",
      by: { name: "Sam Patel", code: "H-004" },
      body: "Thanks Daniel. I’ve got your photos and the estimate.",
      at: new Date("2026-12-04T15:45:00Z"),
    },
    {
      kind: "event",
      id: "e3",
      type: "status_changed",
      visibility: "customer",
      fromStatus: "received",
      toStatus: "assessing",
      note: null,
      reason: null,
      by: { name: "Sam Patel", code: "H-004" },
      at: new Date("2026-12-04T09:10:00Z"),
    },
    {
      kind: "event",
      id: "e1",
      type: "submitted",
      visibility: "customer",
      fromStatus: null,
      toStatus: "received",
      note: null,
      reason: null,
      by: "customer",
      at: new Date("2026-12-03T14:02:00Z"),
    },
  ],
  moves: ["approve", "decline"],
};
