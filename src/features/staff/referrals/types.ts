import type { WriteResult } from "#/lib/validation";
import type { CoverLevel, Product, ReasonCode } from "#/server/db/schema/values";

// What the staff referral queue receives (6.11). Types and copy only, so the UI imports no server
// module.

/** A decision made from a stale page: the referral is no longer waiting (decision 11) */
export const REFERRAL_DECIDED = "This referral has already been decided. Reload to see it.";

export const REFERRAL_STATUS_FILTERS = ["waiting", "approved", "declined"] as const;
export type ReferralStatusFilter = (typeof REFERRAL_STATUS_FILTERS)[number];

export const REFERRAL_PRODUCT_FILTERS = ["all", "car", "home", "business"] as const;
export type ReferralProductFilter = (typeof REFERRAL_PRODUCT_FILTERS)[number];

export const REFERRAL_PAGE_SIZE = 25;

/** A referral waiting longer than a quote is valid gets flagged (decision 14) */
export const OVER_DAYS = 30;

/** Where the next page starts: the sort time to the millisecond, and the id */
export interface ReferralCursor {
  at: string;
  id: string;
}

export interface StaffPerson {
  name: string;
  code: string;
}

export interface ReferralDecisionSummary {
  outcome: "quoted" | "declined";
  loadingPercent: number | null;
  reasonCode: ReasonCode | null;
  by: StaffPerson;
  at: Date;
}

export interface ReferralRow {
  quoteItemId: string;
  quoteReference: string;
  product: Product;
  riskLine: string;
  customerName: string;
  reasonCode: ReasonCode;
  staffReason: string;
  /** Null once declined: a declined item has no selected tier (decision 11) */
  coverLevel: CoverLevel | null;
  /** The item's own annual total at its cover level, before any saving; null once declined */
  pricePence: number | null;
  referredAt: Date;
  overThirtyDays: boolean;
  bundle: boolean;
  decision: ReferralDecisionSummary | null;
}

export interface ReferralPage {
  rows: ReferralRow[];
  next: ReferralCursor | null;
}

export interface CarRisk {
  kind: "car";
  make: string;
  model: string;
  registration: string | null;
  year: number;
  fuelType: string;
  valuePence: number;
  insuranceGroup: number;
  annualMileage: number;
  usage: string;
  overnightLocation: string;
  drivers: {
    name: string;
    isMain: boolean;
    /** On the day the quote was saved */
    age: number;
    licenceYears: number;
    pastClaims: number;
    relationship: string | null;
  }[];
}

export interface HomeRisk {
  kind: "home";
  propertyType: string;
  bedrooms: number;
  yearBuilt: number;
  rebuildCostPence: number;
  contentsValuePence: number;
  hasAlarm: boolean;
  lockType: string;
  pastClaims: number;
  postcodeDistrict: string;
}

export interface BusinessRisk {
  kind: "business";
  tradeClass: string;
  turnoverPence: number;
  employees: number;
  coverSections: string[];
}

export type ReferralRisk = CarRisk | HomeRisk | BusinessRisk;

export interface ReferralPrice {
  coverLevel: CoverLevel;
  premiumPence: number;
  addons: { addon: string; pricePence: number }[];
  iptPence: number;
  feePence: number;
  /** The multi-policy saving or this item's share of the bundle discount, as the decision would total it */
  savingPence: number;
  /** "Multi-policy saving", "Bundle discount", or null with no saving */
  savingLabel: string | null;
  /** After the saving: what the approve button, the toast and the customer's card show */
  totalPence: number;
  /** "car v2" */
  ratingVersion: string;
  /** Present once a handler approved with a loading */
  loadingPercent: number | null;
}

export interface ReferralHistoryEntry {
  outcome: "quoted" | "referred" | "declined";
  reasonCode: ReasonCode | null;
  loadingPercent: number | null;
  by: StaffPerson | "rater";
  note: string | null;
  at: Date;
}

export interface ReferralView {
  quoteItemId: string;
  quoteReference: string;
  product: Product;
  outcome: "referred" | "quoted" | "declined";
  reasonCode: ReasonCode;
  staffReason: string;
  referredAt: Date;
  startDate: string;
  customer: { name: string; firstName: string; email: string; mobile: string | null };
  risk: ReferralRisk | null;
  riskLine: string;
  price: ReferralPrice | null;
  sibling: {
    product: Product;
    riskLine: string;
    outcome: "referred" | "quoted" | "declined";
  } | null;
  history: ReferralHistoryEntry[];
}

export interface ReferralPreview {
  premiumPence: number;
  /** The item's annual total with the loading */
  totalPence: number;
}

export type ReferralDecision =
  | { decision: "approve"; quoteItemId: string; loadingPercent: number; note?: string }
  | { decision: "decline"; quoteItemId: string; reasonCode: ReasonCode; note?: string };

/** A type, not an interface, so it's JSON for the idempotency record */
export type ReferralDecided = {
  quoteItemId: string;
  outcome: "quoted" | "declined";
  totalPence: number | null;
};

/** The queue and page's server calls, passed in as props (the 6.8 pattern) */
export interface ReferralActions {
  loadMore: (
    status: ReferralStatusFilter,
    product: ReferralProductFilter,
    after: ReferralCursor,
    q: string,
  ) => Promise<ReferralPage>;
  preview: (input: { quoteItemId: string; loadingPercent: number }) => Promise<ReferralPreview>;
  decide: (
    input: ReferralDecision,
    idempotencyKey: string,
  ) => Promise<WriteResult<ReferralDecided>>;
}
