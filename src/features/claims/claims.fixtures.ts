import type { ChipKey } from "#/features/claims/incident";
import type { ClaimPolicyOption, ClaimsCentre, DraftView } from "#/server/data/claims";

// Claims test data (6.4): a car and a home policy, a draft on the car, an open and a past claim.

export const carOption: ClaimPolicyOption = {
  id: "p-car",
  reference: "KRB-482913",
  product: "car",
  title: "KR24 BXL",
  subtitle: "Volkswagen Golf",
  startsOn: "2026-03-15",
  endsOn: "2027-03-14",
  homeAddress: null,
  draftReference: "KRB-C-04821",
};

export const homeOption: ClaimPolicyOption = {
  id: "p-home",
  reference: "KRB-517204",
  product: "home",
  title: "Flat 3, 28 Mare Street",
  subtitle: "London",
  startsOn: "2026-08-21",
  endsOn: "2027-08-20",
  homeAddress: "Flat 3, 28 Mare Street, London",
  draftReference: null,
};

export const centre: ClaimsCentre = {
  eligiblePolicies: [carOption, homeOption],
  nextStartsOn: null,
  hasPolicies: true,
  drafts: [
    {
      reference: "KRB-C-04821",
      policyReference: carOption.reference,
      product: "car",
      incidentType: "collision",
      createdAt: new Date("2026-11-28T10:00:00Z"),
      hasDetails: true,
      detailsComplete: false,
    },
  ],
  open: [
    {
      reference: "KRB-C-20931",
      product: "home",
      incidentType: "escape_of_water",
      incidentAt: new Date("2026-09-24T16:40:00Z"),
      status: "assessing",
      policyLine: "14 Elm Road · Leeds",
      updatedAt: new Date("2026-09-26T13:10:00Z"),
      hasNewMessage: true,
    },
  ],
  past: [
    {
      reference: "KRB-C-19682",
      product: "car",
      incidentType: "glass",
      incidentAt: new Date("2026-08-01T09:00:00Z"),
      status: "settled",
      policyLine: "KR24 BXL · Volkswagen Golf",
      updatedAt: new Date("2026-08-20T09:00:00Z"),
      hasNewMessage: false,
    },
  ],
};

const noChips = {
  rearEnded: false,
  otherVehicleInvolved: false,
  injuries: false,
  someoneElseResponsible: false,
  homeUninhabitable: false,
  emergencyRepairsDone: false,
} satisfies Record<ChipKey, boolean>;

export function draftView(overrides: Partial<DraftView> = {}): DraftView {
  return {
    id: "01a22f20-a0a2-767c-865a-542b78d7d238",
    reference: "KRB-C-04821",
    version: 3,
    savedAt: new Date("2026-11-30T17:56:00Z"),
    excessPence: 35_000,
    policy: carOption,
    incidentType: "collision",
    day: null,
    time: null,
    location: null,
    description: null,
    chips: { ...noChips },
    policeAttended: false,
    policeReference: null,
    thirdParties: [],
    ...overrides,
  };
}
