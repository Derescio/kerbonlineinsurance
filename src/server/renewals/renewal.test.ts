import { describe, expect, it } from "vite-plus/test";

import type { StoredCarPolicy, StoredHomePolicy } from "#/server/data/policy-change-rows";

import { nextYearRows, reasonLine, renewalDays, renewalStage } from "./renewal";

// The renewal's days, next year's rating rows and the reason line (6.3e, decisions 4, 5 and 8)

describe("renewalDays", () => {
  it("offers 30 days out, charges 3 days before the new start", () => {
    expect(renewalDays("2027-03-13")).toEqual({
      offerFrom: "2027-02-12",
      paymentDay: "2027-03-11",
      startsOn: "2027-03-14",
    });
  });

  it("crosses a month and a leap day", () => {
    expect(renewalDays("2028-03-01")).toEqual({
      offerFrom: "2028-02-01",
      paymentDay: "2028-02-28",
      startsOn: "2028-03-02",
    });
  });
});

describe("renewalStage", () => {
  it.each([
    ["2027-02-11", "early"],
    ["2027-02-12", "offer"],
    ["2027-03-10", "offer"],
    ["2027-03-11", "charge"],
    ["2027-03-13", "charge"],
    ["2027-03-14", "ended"],
  ] as const)("on %s it's %s", (today, stage) => {
    expect(renewalStage("2027-03-13", today)).toBe(stage);
  });
});

const car = (over: Partial<StoredCarPolicy> = {}) =>
  ({
    product: "car",
    hasClaim: false,
    vehicle: { annualMileage: 8_000 },
    drivers: [
      { id: "m", isMain: true, noClaimsYears: 5 },
      { id: "n", isMain: false, noClaimsYears: 2 },
    ],
    ...over,
  }) as unknown as StoredCarPolicy;

describe("nextYearRows", () => {
  it("grows the main driver's no-claims by a year, and no one else's", () => {
    const next = nextYearRows(car(), {});
    expect(next.drivers.map((d) => d.noClaimsYears)).toEqual([6, 2]);
  });

  it("doesn't grow it after a claim", () => {
    expect(nextYearRows(car({ hasClaim: true }), {}).drivers[0]!.noClaimsYears).toBe(5);
  });

  it("takes the renewal's mileage for a car", () => {
    expect(nextYearRows(car(), { annualMileage: 4_000 }).vehicle.annualMileage).toBe(4_000);
    expect(nextYearRows(car(), {}).vehicle.annualMileage).toBe(8_000);
  });

  it("leaves a home as it is, and doesn't change the stored rows", () => {
    const home = { product: "home", hasClaim: false, property: { pastClaims: 0 } };
    const stored = home as unknown as StoredHomePolicy;
    expect(nextYearRows(stored, { annualMileage: 4_000 })).toEqual(home);
    const original = car();
    nextYearRows(original, { annualMileage: 1 });
    expect(original.vehicle.annualMileage).toBe(8_000);
    expect(original.drivers[0]!.noClaimsYears).toBe(5);
  });
});

describe("reasonLine", () => {
  // The amounts are as the boxes show them: per month for monthly, per year for annual
  const base = {
    plan: "monthly" as const,
    factorsBefore: { driver_age: 1, no_claims_years: 0.8 },
    factorsAfter: { driver_age: 1, no_claims_years: 0.78 },
    versionChanged: false,
    priceChangeReason: null,
    noClaimsYears: null,
  };

  it("names the new version's reason for a rise it explains, in pence under £1", () => {
    expect(
      reasonLine({
        ...base,
        beforePence: 3_820,
        afterPence: 3_910,
        versionChanged: true,
        priceChangeReason: "repair costs have risen",
        noClaimsYears: 6,
      }),
    ).toBe(
      "Your price went up by 90p because repair costs have risen. Your no-claims discount grows to 6 years.",
    );
  });

  it("names the biggest factor that moved the same way as the price, per year when annual", () => {
    expect(
      reasonLine({
        ...base,
        plan: "annual",
        beforePence: 60_000,
        afterPence: 58_760,
        factorsBefore: { driver_age: 1.1, no_claims_years: 0.8 },
        factorsAfter: { driver_age: 1.06, no_claims_years: 0.8 },
      }),
    ).toBe("Your price went down by £12.40 because the main driver is a year older.");
  });

  it("says which way the mileage went", () => {
    const line = (after: number) =>
      reasonLine({
        ...base,
        plan: "annual",
        beforePence: 60_000,
        afterPence: after,
        factorsBefore: { annual_mileage: 1 },
        factorsAfter: { annual_mileage: after / 60_000 },
      });
    expect(line(57_000)).toBe(
      "Your price went down by £30.00 because you’ve told us you’ll drive fewer miles.",
    );
    expect(line(63_000)).toBe(
      "Your price went up by £30.00 because you’ve told us you’ll drive more miles.",
    );
  });

  it("falls back to our prices having changed for a version with no reason", () => {
    expect(
      reasonLine({
        ...base,
        plan: "annual",
        beforePence: 60_000,
        afterPence: 63_000,
        factorsAfter: base.factorsBefore,
        versionChanged: true,
      }),
    ).toBe("Your price went up by £30.00 because our prices have changed.");
  });

  it("ends after the amount with no clear single reason", () => {
    expect(
      reasonLine({
        ...base,
        plan: "annual",
        beforePence: 60_000,
        afterPence: 61_000,
        factorsAfter: base.factorsBefore,
      }),
    ).toBe("Your price went up by £10.00.");
  });

  it("says when it stays the same", () => {
    expect(reasonLine({ ...base, beforePence: 60_000, afterPence: 60_000 })).toBe(
      "Your price stays the same.",
    );
  });
});
