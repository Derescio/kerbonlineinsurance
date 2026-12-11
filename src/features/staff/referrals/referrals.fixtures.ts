import { vi } from "vite-plus/test";

import type { ReferralActions, ReferralPage, ReferralRow, ReferralView } from "./types";

// The brief's sample data (6.11; frames 370:23620 to 370:28228)

/** Monday 7 December 2026, 09:00 in London */
export const NOW = Date.parse("2026-12-07T09:00:00Z");

const sam = { name: "Sam Patel", code: "H-004" };
const rosa = { name: "Rosa Alvarez", code: "H-001" };

const row = (over: Partial<ReferralRow>): ReferralRow => ({
  quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000001",
  quoteReference: "KRB-Q-10412",
  product: "car",
  riskLine: "Porsche 911 Carrera · KR23 PZX",
  customerName: "Marcus Hale",
  reasonCode: "high_insurance_group",
  staffReason: "Insurance group 50, above the referral line of 40",
  coverLevel: "comprehensive",
  pricePence: 218_400,
  referredAt: new Date("2026-12-01T09:12:00Z"),
  overThirtyDays: false,
  bundle: false,
  decision: null,
  ...over,
});

export const waitingPage: ReferralPage = {
  rows: [
    row({}),
    row({
      quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000002",
      quoteReference: "KRB-Q-10433",
      product: "home",
      riskLine: "5-bed detached · GU4",
      customerName: "Helen Ashworth",
      reasonCode: "high_rebuild_cost",
      staffReason: "Rebuild cost £1,400,000, above the referral line of £1,000,000",
      pricePence: 131_240,
      referredAt: new Date("2026-12-02T17:40:00Z"),
      bundle: true,
    }),
    row({
      quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000003",
      quoteReference: "KRB-Q-10461",
      product: "business",
      riskLine: "Florist · £6,200,000 turnover",
      customerName: "Bloom & Stem Ltd",
      reasonCode: "high_turnover",
      staffReason: "Turnover £6,200,000, above the referral line of £5,000,000",
      coverLevel: "comprehensive",
      pricePence: 482_000,
      referredAt: new Date("2026-12-05T19:55:00Z"),
    }),
  ],
  next: { at: "2026-12-05T19:55:00.000Z", id: "0193a0b2-1c3d-7e4f-8a5b-000000000003" },
};

export const morePage: ReferralPage = {
  rows: [
    row({
      quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000004",
      quoteReference: "KRB-Q-10102",
      riskLine: "Audi RS6 · AU19 RSX",
      customerName: "Nina Carr",
      referredAt: new Date("2026-11-03T10:00:00Z"),
      overThirtyDays: true,
    }),
  ],
  next: null,
};

export const approvedPage: ReferralPage = {
  rows: [
    row({
      quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000005",
      quoteReference: "KRB-Q-10398",
      decision: {
        outcome: "quoted",
        loadingPercent: 15,
        reasonCode: null,
        by: sam,
        at: new Date("2026-12-05T11:20:00Z"),
      },
    }),
  ],
  next: null,
};

export const declinedPage: ReferralPage = {
  rows: [
    row({
      quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000006",
      quoteReference: "KRB-Q-10377",
      product: "home",
      riskLine: "3-bed semi · LS6",
      coverLevel: null,
      pricePence: null,
      decision: {
        outcome: "declined",
        loadingPercent: null,
        reasonCode: "past_claims",
        by: rosa,
        at: new Date("2026-12-04T15:00:00Z"),
      },
    }),
  ],
  next: null,
};

export const carView: ReferralView = {
  quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000001",
  quoteReference: "KRB-Q-10412",
  product: "car",
  outcome: "referred",
  reasonCode: "high_insurance_group",
  staffReason: "Insurance group 50, above the referral line of 40",
  referredAt: new Date("2026-12-01T09:12:00Z"),
  startDate: "2026-12-15",
  customer: {
    name: "Marcus Hale",
    firstName: "Marcus",
    email: "marcus.hale@example.com",
    mobile: null,
  },
  risk: {
    kind: "car",
    make: "Porsche",
    model: "911 Carrera 3.0",
    registration: "KR23 PZX",
    year: 2023,
    fuelType: "petrol",
    valuePence: 11_800_000,
    insuranceGroup: 50,
    annualMileage: 8_000,
    usage: "commuting",
    overnightLocation: "driveway",
    drivers: [
      {
        name: "Marcus Hale",
        isMain: true,
        age: 46,
        licenceYears: 24,
        pastClaims: 0,
        relationship: null,
      },
      {
        name: "Claire Hale",
        isMain: false,
        age: 44,
        licenceYears: 22,
        pastClaims: 0,
        relationship: "spouse",
      },
    ],
  },
  riskLine: "Porsche 911 Carrera 3.0 · KR23 PZX",
  price: {
    coverLevel: "comprehensive",
    premiumPence: 196_000,
    addons: [{ addon: "breakdown", pricePence: 8_400 }],
    iptPence: 23_520,
    feePence: 2_500,
    savingPence: 0,
    savingLabel: null,
    totalPence: 230_420,
    ratingVersion: "car v2",
    loadingPercent: null,
  },
  sibling: null,
  history: [
    {
      outcome: "referred",
      reasonCode: "high_insurance_group",
      loadingPercent: null,
      by: "rater",
      note: null,
      at: new Date("2026-12-01T09:12:00Z"),
    },
  ],
};

export const homeBundleView: ReferralView = {
  ...carView,
  quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000002",
  quoteReference: "KRB-Q-10433",
  product: "home",
  reasonCode: "high_rebuild_cost",
  staffReason: "Rebuild cost £1,400,000, above the referral line of £1,000,000",
  customer: { ...carView.customer, name: "Helen Ashworth", firstName: "Helen" },
  risk: {
    kind: "home",
    propertyType: "detached",
    bedrooms: 5,
    yearBuilt: 1998,
    rebuildCostPence: 140_000_000,
    contentsValuePence: 9_000_000,
    hasAlarm: true,
    lockType: "multipoint",
    pastClaims: 0,
    postcodeDistrict: "GU4",
  },
  riskLine: "5-bed detached · GU4",
  sibling: { product: "car", riskLine: "Range Rover Sport · GU71 RRS", outcome: "referred" },
};

export const businessView: ReferralView = {
  ...carView,
  quoteItemId: "0193a0b2-1c3d-7e4f-8a5b-000000000003",
  quoteReference: "KRB-Q-10461",
  product: "business",
  reasonCode: "high_turnover",
  staffReason: "Turnover £6,200,000, above the referral line of £5,000,000",
  risk: {
    kind: "business",
    tradeClass: "florist",
    turnoverPence: 620_000_000,
    employees: 14,
    coverSections: ["contents_stock", "business_interruption"],
  },
  riskLine: "Florist · £6,200,000 turnover",
};

export const approvedView: ReferralView = {
  ...carView,
  quoteReference: "KRB-Q-10398",
  outcome: "quoted",
  price: { ...carView.price!, premiumPence: 225_400, loadingPercent: 15 },
  history: [
    ...carView.history,
    {
      outcome: "quoted",
      reasonCode: null,
      loadingPercent: 15,
      by: sam,
      note: "Checked the garage and tracker.",
      at: new Date("2026-12-05T11:20:00Z"),
    },
  ],
};

export const declinedView: ReferralView = {
  ...carView,
  quoteReference: "KRB-Q-10377",
  outcome: "declined",
  price: null,
  history: [
    ...carView.history,
    {
      outcome: "declined",
      reasonCode: "past_claims",
      loadingPercent: null,
      by: rosa,
      note: "Three claims in two years.",
      at: new Date("2026-12-04T15:00:00Z"),
    },
  ],
};

export function fakeActions(over: Partial<ReferralActions> = {}): ReferralActions {
  return {
    loadMore: vi.fn(async () => morePage),
    preview: vi.fn(async ({ loadingPercent }) => ({
      premiumPence: Math.round(196_000 * (1 + loadingPercent / 100)),
      totalPence: loadingPercent === 20 ? 275_184 : 230_420,
    })),
    decide: vi.fn(async (input) => ({
      ok: true as const,
      data: {
        quoteItemId: input.quoteItemId,
        outcome: input.decision === "approve" ? ("quoted" as const) : ("declined" as const),
        totalPence: input.decision === "approve" ? 275_184 : null,
      },
    })),
    ...over,
  };
}
