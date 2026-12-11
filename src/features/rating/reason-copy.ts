import type { ReasonCode } from "#/server/db/schema/values";

import type { RatingInputs } from "./types";

// What each referral or decline rule is called (6.11, decision 13). Staff see the rule and, where it
// has one, the figure that tripped it; the customer sees a neutral line with no threshold or figure
// (5.4, decisions 3 and 14).

export const REASON_COPY: Record<ReasonCode, { staff: string; customer: string }> = {
  outside_cover_area: {
    staff: "Postcode outside the UK market",
    customer: "We can’t cover addresses in this area",
  },
  vehicle_value_too_high: {
    staff: "Car value above the decline line",
    customer: "The car’s value is above what we can cover",
  },
  young_driver_high_group: {
    staff: "Young driver with a high insurance group",
    customer: "We can’t cover a driver of this age with this car",
  },
  high_insurance_group: {
    staff: "Insurance group above the referral line",
    customer: "The car’s insurance group is above what we can cover online",
  },
  high_vehicle_value: {
    staff: "Car value above the referral line",
    customer: "The car’s value is above what we can cover online",
  },
  past_claims: {
    staff: "Past claims at or above the referral line",
    customer: "The number of past claims is more than we can cover online",
  },
  new_licence_high_group: {
    staff: "New licence with a high insurance group",
    customer: "A new driver with this car is more than we can cover online",
  },
  driver_age: {
    staff: "Driver age at or above the referral line",
    customer: "A driver’s age means we can’t cover this online",
  },
  rebuild_cost_too_high: {
    staff: "Rebuild cost above the decline line",
    customer: "The rebuild cost is above what we can cover",
  },
  high_rebuild_cost: {
    staff: "Rebuild cost above the referral line",
    customer: "The rebuild cost is above what we can cover online",
  },
  high_contents_value: {
    staff: "Contents value above the referral line",
    customer: "The contents value is above what we can cover online",
  },
  old_property: {
    staff: "Built in or before the referral year",
    customer: "The age of the property means we can’t cover it online",
  },
  high_turnover: {
    staff: "Turnover above the referral line",
    customer: "The business’s turnover is above what we can cover online",
  },
  many_employees: {
    staff: "Employees at or above the referral line",
    customer: "The number of employees is more than we can cover online",
  },
  high_risk_employees: {
    staff: "High-risk trade with many employees",
    customer: "This trade with this many employees is more than we can cover online",
  },
  premium_above_max: {
    staff: "Premium above the maximum",
    customer: "The price for this cover is above what we can offer online",
  },
  vehicle_not_rated: {
    staff: "No rating band for this car in this rating version",
    customer: "We need to check the details of this car",
  },
};

/** Each rule's short name, for the staff queue and the decline reason select (6.11) */
export const REASON_LABELS: Record<ReasonCode, string> = {
  outside_cover_area: "Outside the cover area",
  vehicle_value_too_high: "Car value too high",
  young_driver_high_group: "Young driver with a high group",
  high_insurance_group: "High insurance group",
  high_vehicle_value: "High vehicle value",
  past_claims: "Past claims",
  new_licence_high_group: "New licence with a high group",
  driver_age: "Driver age",
  rebuild_cost_too_high: "Rebuild cost too high",
  high_rebuild_cost: "High rebuild cost",
  high_contents_value: "High contents value",
  old_property: "Old property",
  high_turnover: "High turnover",
  many_employees: "Many employees",
  high_risk_employees: "High-risk trade with many employees",
  premium_above_max: "Premium above maximum",
  vehicle_not_rated: "Car not rated",
};

/**
 * The reasons a handler may decline each product with, most likely first (6.11 preview check): a
 * home never offers car rules. Covers every rule eligibility.ts can refer or decline it on, plus the
 * maximum premium. The cover-area decline happens before rating, so it is never a handler's choice.
 */
export const REASON_CODES_BY_PRODUCT: Record<"car" | "home" | "business", readonly ReasonCode[]> = {
  car: [
    "high_insurance_group",
    "high_vehicle_value",
    "past_claims",
    "new_licence_high_group",
    "driver_age",
    "vehicle_value_too_high",
    "young_driver_high_group",
    "premium_above_max",
    "vehicle_not_rated",
  ],
  home: [
    "high_rebuild_cost",
    "high_contents_value",
    "old_property",
    "past_claims",
    "rebuild_cost_too_high",
    "premium_above_max",
  ],
  business: ["high_turnover", "many_employees", "high_risk_employees", "premium_above_max"],
};

export interface ReasonFacts {
  inputs: RatingInputs;
  params: (name: string) => number;
}

const wholePounds = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});
const money = (pence: number) => wholePounds.format(pence / 100);
const plain = (n: number) => String(n);

/** A rule that compares one input with one parameter, as eligibility.ts does */
interface FigureRule {
  label: string;
  value: (i: RatingInputs) => number | undefined;
  param: string;
  format: (n: number) => string;
  /** A "built in or before" line (old_property); the rest are "at or above" lines */
  max?: boolean;
}

const car = (i: RatingInputs) => (i.product === "car" ? i.inputs : undefined);
const home = (i: RatingInputs) => (i.product === "home" ? i.inputs : undefined);
const business = (i: RatingInputs) => (i.product === "business" ? i.inputs : undefined);

const FIGURES: Partial<Record<ReasonCode, FigureRule>> = {
  high_insurance_group: {
    label: "Insurance group",
    value: (i) => car(i)?.vehicle.insuranceGroup,
    param: "refer_insurance_group_min",
    format: plain,
  },
  high_vehicle_value: {
    label: "Car value",
    value: (i) => car(i)?.vehicle.valuePence,
    param: "refer_value_pence_min",
    format: money,
  },
  past_claims: {
    label: "Past claims",
    value: (i) => car(i)?.pastClaims ?? home(i)?.pastClaims,
    param: "refer_past_claims_min",
    format: plain,
  },
  high_rebuild_cost: {
    label: "Rebuild cost",
    value: (i) => home(i)?.rebuildCostPence,
    param: "refer_rebuild_pence_min",
    format: money,
  },
  high_contents_value: {
    label: "Contents value",
    value: (i) => home(i)?.contentsValuePence,
    param: "refer_contents_pence_min",
    format: money,
  },
  old_property: {
    label: "Built",
    value: (i) => home(i)?.yearBuilt,
    param: "refer_year_built_max",
    format: plain,
    max: true,
  },
  high_turnover: {
    label: "Turnover",
    value: (i) => business(i)?.turnoverPence,
    param: "refer_turnover_pence_min",
    format: money,
  },
  many_employees: {
    label: "Employees",
    value: (i) => business(i)?.employees,
    param: "refer_employees_min",
    format: plain,
  },
};

/** The rule in staff words, with the figure and the line where the rule has one */
export function staffReasonLine(code: ReasonCode, facts: ReasonFacts): string {
  const rule = FIGURES[code];
  const value = rule?.value(facts.inputs);
  if (!rule || value === undefined) return REASON_COPY[code].staff;
  let line: number;
  try {
    line = facts.params(rule.param);
  } catch {
    return REASON_COPY[code].staff;
  }
  // Eligibility refers at the line itself, so a figure on it is "at" (or "in"), not "above"
  const word = rule.max ? (value === line ? "in" : "before") : value === line ? "at" : "above";
  return `${rule.label} ${rule.format(value)}, ${word} the referral line of ${rule.format(line)}`;
}
