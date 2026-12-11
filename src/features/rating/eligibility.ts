import type { ReasonCode } from "#/server/db/schema/values";
import { CROWN_DEPENDENCIES } from "#/server/reference/postcode-areas";

import type { Tables } from "./tables";
import type { BusinessInputs, CarDriver, CarInputs, HomeInputs } from "./types";

// Eligibility (5.4, spec decisions 8 and 14): pure functions beside the raters. The rule types are
// here; the numbers are the version's parameters (4.8 call 17). Declines come before referrals and
// the first rule hit wins. They never read a sensitive characteristic: the inputs have none.

export type Eligibility = {
  outcome: "referred" | "declined";
  reason: ReasonCode;
  /** "main", a named driver's 1-based position, or null when the rule isn't about a driver */
  driver: "main" | number | null;
} | null;

/**
 * One rule a risk trips (6.11b, decision 9). `figure` is the input the rule tested where a higher
 * figure is a riskier one (an underwriter's approval covers up to it); null for rules without one.
 */
export interface Hit {
  outcome: "referred" | "declined";
  reason: ReasonCode;
  driver: "main" | number | null;
  figure: number | null;
}

const refer = (
  reason: ReasonCode,
  figure: number | null,
  driver: "main" | number | null = null,
): Hit => ({ outcome: "referred", reason, driver, figure });
const decline = (
  reason: ReasonCode,
  figure: number | null,
  driver: "main" | number | null = null,
): Hit => ({ outcome: "declined", reason, driver, figure });

const first = (hits: Hit[]): Eligibility =>
  hits[0] ? { outcome: hits[0].outcome, reason: hits[0].reason, driver: hits[0].driver } : null;

/** Jersey, Guernsey and the Isle of Man are separate insurance markets (4.8 call 6) */
export function coverAreaEligibility(postcodeArea: string): Eligibility {
  return (CROWN_DEPENDENCIES as readonly string[]).includes(postcodeArea)
    ? { outcome: "declined", reason: "outside_cover_area", driver: null }
    : null;
}

/** Every driver the test trips, main first, then each named driver by position */
function driversWhere(
  i: CarInputs,
  test: (d: CarDriver) => boolean,
): ["main" | number, CarDriver][] {
  const all: ["main" | number, CarDriver][] = [
    ["main", i.driver],
    ...i.namedDrivers.map((d, index): [number, CarDriver] => [index + 1, d]),
  ];
  return all.filter(([, d]) => test(d));
}

/** Every rule a car trips: declines first, then referrals, each in the order they're checked */
export function carHits(t: Tables, i: CarInputs): Hit[] {
  const group = i.vehicle.insuranceGroup;
  const value = i.vehicle.valuePence;
  const hits: Hit[] = [];

  if (value >= t.param("decline_value_pence_min"))
    hits.push(decline("vehicle_value_too_high", value));
  for (const [driver, d] of driversWhere(
    i,
    (d) =>
      (d.age <= t.param("decline_young_age_max") && group >= t.param("decline_young_group_min")) ||
      (d.age < 25 && group >= t.param("decline_under25_group_min")),
  )) {
    hits.push(decline("young_driver_high_group", d.age, driver));
  }

  if (group >= t.param("refer_insurance_group_min"))
    hits.push(refer("high_insurance_group", group));
  if (value >= t.param("refer_value_pence_min")) hits.push(refer("high_vehicle_value", value));
  if (i.pastClaims >= t.param("refer_past_claims_min"))
    hits.push(refer("past_claims", i.pastClaims));
  for (const [driver] of driversWhere(
    i,
    (d) =>
      d.licenceYears <= t.param("refer_new_licence_years_max") &&
      group >= t.param("refer_new_licence_group_min"),
  )) {
    hits.push(refer("new_licence_high_group", group, driver));
  }
  for (const [driver, d] of driversWhere(i, (d) => d.age >= t.param("refer_age_min"))) {
    hits.push(refer("driver_age", d.age, driver));
  }
  return hits;
}

export function carEligibility(t: Tables, i: CarInputs): Eligibility {
  return first(carHits(t, i));
}

export function homeHits(t: Tables, i: HomeInputs): Hit[] {
  const hits: Hit[] = [];
  if (i.rebuildCostPence >= t.param("decline_rebuild_pence_min")) {
    hits.push(decline("rebuild_cost_too_high", i.rebuildCostPence));
  }
  if (i.rebuildCostPence >= t.param("refer_rebuild_pence_min")) {
    hits.push(refer("high_rebuild_cost", i.rebuildCostPence));
  }
  if (i.contentsValuePence >= t.param("refer_contents_pence_min")) {
    hits.push(refer("high_contents_value", i.contentsValuePence));
  }
  if (i.yearBuilt <= t.param("refer_year_built_max")) hits.push(refer("old_property", null));
  if (i.pastClaims >= t.param("refer_past_claims_min"))
    hits.push(refer("past_claims", i.pastClaims));
  return hits;
}

export function homeEligibility(t: Tables, i: HomeInputs): Eligibility {
  return first(homeHits(t, i));
}

export function businessHits(t: Tables, i: BusinessInputs): Hit[] {
  const trade = t.lookup("trade", "trade_band", i.tradeClass, "trade");
  const hits: Hit[] = [];
  if (i.turnoverPence >= t.param("refer_turnover_pence_min")) {
    hits.push(refer("high_turnover", i.turnoverPence));
  }
  if (i.employees >= t.param("refer_employees_min"))
    hits.push(refer("many_employees", i.employees));
  if (trade.band === "E" && i.employees >= t.param("refer_high_risk_employees_min")) {
    hits.push(refer("high_risk_employees", i.employees));
  }
  return hits;
}

export function businessEligibility(t: Tables, i: BusinessInputs): Eligibility {
  return first(businessHits(t, i));
}
