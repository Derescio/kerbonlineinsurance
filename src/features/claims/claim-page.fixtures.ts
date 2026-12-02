import type {
  ClaimEventView,
  ClaimPageView,
  MessageView,
  SettlementView,
} from "#/server/data/claims";

import type { SubmittedStatus } from "./status-labels";

// The claim page's sample data, as the 6.6 brief and frames draw it (KRB-C-20931, Priya Shah)

const at = (iso: string) => new Date(iso);
let id = 1;
const event = (type: string, iso: string, over: Partial<ClaimEventView> = {}): ClaimEventView => ({
  id: id++,
  type,
  fromStatus: null,
  toStatus: null,
  note: null,
  createdAt: at(iso),
  ...over,
});
const move = (from: string, to: string, iso: string, note: string | null = null) =>
  event("status_changed", iso, { fromStatus: from, toStatus: to, note });

const TIMELINES: Record<SubmittedStatus, ClaimEventView[]> = {
  received: [event("submitted", "2026-09-24T16:58:00Z", { toStatus: "received" })],
  assessing: [
    event("submitted", "2026-09-24T16:58:00Z", { toStatus: "received" }),
    move("received", "assessing", "2026-09-25T08:12:00Z"),
    event("file_added", "2026-09-25T10:00:00Z", { note: "photo" }),
    event("file_added", "2026-09-25T10:01:00Z", { note: "photo" }),
  ],
  approved: [
    event("submitted", "2026-09-24T16:58:00Z", { toStatus: "received" }),
    move("received", "assessing", "2026-09-25T08:12:00Z"),
    move("assessing", "approved", "2026-10-02T09:00:00Z"),
    event("settlement_scheduled", "2026-10-02T09:05:00Z"),
  ],
  declined: [
    event("submitted", "2026-09-24T16:58:00Z", { toStatus: "received" }),
    move("received", "assessing", "2026-09-25T08:12:00Z"),
    move(
      "assessing",
      "declined",
      "2026-09-28T10:00:00Z",
      "The damage happened before your cover started.",
    ),
  ],
  settled: [
    event("submitted", "2026-09-24T16:58:00Z", { toStatus: "received" }),
    move("received", "assessing", "2026-09-25T08:12:00Z"),
    move("assessing", "approved", "2026-10-02T09:00:00Z"),
    event("settlement_scheduled", "2026-10-02T09:05:00Z"),
    move("approved", "settled", "2026-10-09T08:00:00Z"),
    event("settlement_paid", "2026-10-09T08:05:00Z"),
  ],
};

export const priya = (over: Partial<MessageView> = {}): MessageView => ({
  id: `m${id++}`,
  from: "staff",
  senderName: "Priya Shah",
  body: "Thanks for your claim. I’m looking at it now and will be in touch if I need anything else.",
  createdAt: at("2026-09-26T09:05:00Z"),
  isNew: false,
  ...over,
});

export const thread: MessageView[] = [
  priya(),
  {
    id: "m-you",
    from: "customer",
    senderName: null,
    body: "Do you need any photos?",
    createdAt: at("2026-09-26T11:31:00Z"),
    isNew: false,
  },
  priya({
    id: "m-new",
    body: "Yes please, a photo of the other car’s registration would help.",
    createdAt: at("2026-09-26T13:10:00Z"),
    isNew: true,
  }),
];

export const settlement = (over: Partial<SettlementView> = {}): SettlementView => ({
  approvedPence: 184_000,
  excessPence: 35_000,
  payoutPence: 149_000,
  payeeName: "J Carter",
  accountLast4: "4821",
  status: "scheduled",
  expectedOn: "2026-10-10",
  paidAt: null,
  ...over,
});

export function claimPage(
  status: SubmittedStatus,
  over: Partial<ClaimPageView> = {},
): ClaimPageView {
  return {
    id: "01a22f20-a0a2-767c-865a-542b78d7d238",
    reference: "KRB-C-20931",
    status,
    product: "car",
    policyLine: "KR24 BXL · Volkswagen Golf",
    excessPence: 35_000,
    submittedAt: at("2026-09-24T16:58:00Z"),
    lastUpdatedAt: at("2026-09-25T08:12:00Z"),
    readAt: at("2026-10-10T12:00:00Z"),
    handlerName: status === "received" ? null : "Priya Shah",
    details: {
      incidentType: "collision",
      incidentAt: at("2026-09-24T16:40:00Z"),
      location: "Tesco car park, LS6",
      description:
        "Reversing out of a space when another car pulled out behind me and hit my rear bumper.",
      chips: {
        otherVehicleInvolved: true,
        rearEnded: true,
        injuries: false,
        someoneElseResponsible: false,
        homeUninhabitable: false,
        emergencyRepairsDone: false,
      },
      policeAttended: false,
      policeReference: null,
      thirdParties: [
        {
          name: "Other driver",
          registration: "KX19 ABC",
          insurerName: null,
          policyNumber: null,
          phone: null,
        },
      ],
    },
    events: TIMELINES[status],
    settlement:
      status === "approved"
        ? settlement()
        : status === "settled"
          ? settlement({ status: "paid", paidAt: at("2026-10-09T08:05:00Z") })
          : null,
    messages: status === "received" ? [] : thread,
    files: [],
    ...over,
  };
}
