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

/** New quotes, policy changes, or both (6.11b, decision 6) */
export const REFERRAL_TYPE_FILTERS = ["all", "quote", "change"] as const;
export type ReferralTypeFilter = (typeof REFERRAL_TYPE_FILTERS)[number];

/** A quote referral for cover the customer has since bought (6.11b, decision 18) */
export const HELD_COVER_STAFF = "The customer has since bought this cover.";

/** A handler's decision on a change that no longer waits: the policy changed under it (6.11b) */
export const CHANGE_GONE_STAFF = "This change is no longer waiting";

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
  /** Set in the merged queue (6.11b); 6.11's quote-only list leaves it out */
  kind?: "quote";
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

/** A referred policy change in the queue (6.11b, decision 6) */
export interface ChangeReferralRow {
  kind: "change";
  changeId: string;
  policyReference: string;
  product: Product;
  /** "Replace car with Mercedes-AMG A 45 S" */
  summary: string;
  customerName: string;
  reasonCode: ReasonCode;
  staffReason: string;
  /** The policy's year today, and with the change before any loading; null when it can't be priced */
  nowPence: number | null;
  afterPence: number | null;
  sentAt: Date;
  decision: ReferralDecisionSummary | null;
}

export type QueueRow = ReferralRow | ChangeReferralRow;

/** The merged queue's page: quotes and changes, in one order (6.11b, decision 6) */
export interface QueuePage {
  rows: QueueRow[];
  next: ReferralCursor | null;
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
  /** Waiting, but for cover the customer has since bought: shown with no actions (6.11b) */
  heldCover?: boolean;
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
    type?: ReferralTypeFilter,
  ) => Promise<QueuePage>;
  preview: (input: { quoteItemId: string; loadingPercent: number }) => Promise<ReferralPreview>;
  decide: (
    input: ReferralDecision,
    idempotencyKey: string,
  ) => Promise<WriteResult<ReferralDecided>>;
}

// A referred policy change (6.11b, decisions 7 to 10)

export interface ChangePrice {
  /** The policy's year as it stands, and with the change; with the loading once one is chosen */
  nowPence: number;
  afterPence: number;
  /** The year's difference with IPT */
  diffPence: number;
  settlement: "charge" | "refund" | "instalments" | "none";
  amountPence: number;
  /** "You'll pay £969.64 now for the rest of the year", as the customer would see it today */
  priceLine: string;
  /** "car v1" */
  ratingVersion: string;
  daysLeft: number;
  termDays: number;
}

export interface ChangeReferralView {
  changeId: string;
  policyReference: string;
  product: Product;
  status: "referred" | "approved" | "declined" | "withdrawn" | "applied" | "abandoned";
  summary: string;
  reasonCode: ReasonCode;
  staffReason: string;
  sentAt: Date;
  /** Approved: the last day the customer can confirm it */
  confirmBy: string | null;
  customer: { name: string; email: string; mobile: string | null };
  change: { now: string[]; asked: string[] };
  policy: {
    coverLevel: CoverLevel;
    paymentPlan: "annual" | "monthly";
    startsOn: string;
    endsOn: string;
    lines: string[];
    loadingPercent: number | null;
    approvals: string[];
  };
  /** Without any loading; null when the change can't be priced on the policy's rates */
  price: ChangePrice | null;
  /** The loading of the handler's approval, once approved */
  approvedLoading: number | null;
  canApprove: boolean;
  history: ReferralHistoryEntry[];
}

export type ChangeDecision =
  | { decision: "approve"; changeId: string; loadingPercent: number; note?: string }
  | { decision: "decline"; changeId: string; reasonCode: ReasonCode; note?: string };

/** A type, not an interface, so it's JSON for the idempotency record */
export type ChangeDecided = {
  changeId: string;
  /** "withdrawn": the policy changed while it waited, so it no longer waits (decision 8) */
  outcome: "approved" | "declined" | "withdrawn";
};
