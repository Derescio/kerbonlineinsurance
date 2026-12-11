import { describe, expect, it } from "vite-plus/test";

import { reasonCodes } from "#/server/db/schema/values";

import { REASON_COPY, staffReasonLine } from "./reason-copy";
import type { CarInputs, RatingInputs } from "./types";

const params = (values: Record<string, number>) => (name: string) => {
  const v = values[name];
  if (v === undefined) throw new Error(`no param ${name}`);
  return v;
};

const car = (vehicle: Partial<CarInputs["vehicle"]>): RatingInputs =>
  ({
    product: "car",
    inputs: { vehicle: { insuranceGroup: 10, valuePence: 1_000_000, ...vehicle } },
  }) as unknown as RatingInputs;

describe("reason copy (6.11, decision 13)", () => {
  it("every reason code has a staff and a customer line", () => {
    for (const code of reasonCodes) {
      expect(REASON_COPY[code].staff.length).toBeGreaterThan(0);
      expect(REASON_COPY[code].customer.length).toBeGreaterThan(0);
    }
  });

  it("no customer line contains a digit or £", () => {
    for (const code of reasonCodes) {
      expect(REASON_COPY[code].customer).not.toMatch(/[0-9£]/);
    }
  });

  it("keeps the spec's fixed customer lines", () => {
    expect(REASON_COPY.high_vehicle_value.customer).toBe(
      "The car’s value is above what we can cover online",
    );
    expect(REASON_COPY.past_claims.customer).toBe(
      "The number of past claims is more than we can cover online",
    );
    expect(REASON_COPY.premium_above_max.customer).toBe(
      "The price for this cover is above what we can offer online",
    );
  });

  it("staffReasonLine gives the figure for high_insurance_group", () => {
    expect(
      staffReasonLine("high_insurance_group", {
        inputs: car({ insuranceGroup: 50 }),
        params: params({ refer_insurance_group_min: 40 }),
      }),
    ).toBe("Insurance group 50, above the referral line of 40");
  });

  it("staffReasonLine gives money figures in pounds", () => {
    expect(
      staffReasonLine("high_vehicle_value", {
        inputs: car({ valuePence: 9_600_000 }),
        params: params({ refer_value_pence_min: 7_500_000 }),
      }),
    ).toBe("Car value £96,000, above the referral line of £75,000");
  });

  it("staffReasonLine falls back to the staff line", () => {
    expect(staffReasonLine("driver_age", { inputs: car({}), params: params({}) })).toBe(
      REASON_COPY.driver_age.staff,
    );
  });
});
