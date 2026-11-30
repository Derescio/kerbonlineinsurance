import { describe, expect, it } from "vite-plus/test";

import {
  carAndHome,
  greetingLine,
  isCovered,
  isHeld,
  overviewStats,
  pairRenewals,
  rowStatus,
} from "./overview-model";
import { policy } from "./overview.fixtures";

// The Overview's sums and labels (6.1, decisions 3–5). "Held" is active (or starting later) or
// lapsed; cancelled and ended policies don't count.

const today = "2026-11-18";

describe("isHeld and isCovered", () => {
  it("holds an active policy, and one starting later, and both are cover", () => {
    for (const p of [policy(), policy({ startsOn: "2026-12-01", endsOn: "2027-11-30" })]) {
      expect(isHeld(p, today)).toBe(true);
      expect(isCovered(p, today)).toBe(true);
    }
  });
  it("holds a lapsed policy, but it isn't cover", () => {
    const lapsed = policy({ status: "lapsed" });
    expect(isHeld(lapsed, today)).toBe(true);
    expect(isCovered(lapsed, today)).toBe(false);
  });
  it("holds neither a cancelled policy nor one that has ended", () => {
    for (const p of [
      policy({ status: "cancelled" }),
      policy({ startsOn: "2025-01-01", endsOn: "2025-12-31" }),
    ]) {
      expect(isHeld(p, today)).toBe(false);
      expect(isCovered(p, today)).toBe(false);
    }
  });
});

describe("overviewStats", () => {
  it("counts a renewed home once until next year starts (6.3e, Damion's manual check)", () => {
    const stats = overviewStats(
      [
        policy({ id: "home", product: "home", annualPremiumPence: 48_412 }),
        policy({
          id: "next",
          product: "home",
          startsOn: "2027-03-14",
          endsOn: "2028-03-13",
          renewalOfPolicyId: "home",
          annualPremiumPence: 50_156,
          earnedBy: { policyId: "car", savingPence: 4_000 },
        }),
        policy({ id: "car" }),
      ],
      today,
    );
    expect(stats).toEqual({
      held: 2,
      yearPence: 48_412 + 53_640,
      bundleSavingPence: 0,
      earnedSavingPence: 0,
    });
  });

  it("counts held policies and sums their yearly premiums, with a whole bundle's saving", () => {
    const bundle = { id: "b1", savingPence: 9_600, ownSavingPence: 4_800 };
    const stats = overviewStats(
      [
        policy({ id: "car", bundle, annualPremiumPence: 53_640 }),
        policy({ id: "home", product: "home", bundle, annualPremiumPence: 54_780 }),
        policy({ id: "old", status: "cancelled", annualPremiumPence: 40_000 }),
      ],
      today,
    );
    expect(stats).toEqual({
      held: 2,
      yearPence: 108_420,
      bundleSavingPence: 9_600,
      earnedSavingPence: 0,
    });
  });
  it("keeps only the held policy's share of a bundle's saving once the other is cancelled (6.3d)", () => {
    const stats = overviewStats(
      [
        policy({ id: "car", bundle: { id: "b1", savingPence: 9_600, ownSavingPence: 4_500 } }),
        policy({
          id: "home",
          product: "home",
          bundle: { id: "b1", savingPence: 9_600, ownSavingPence: 5_100 },
          status: "cancelled",
        }),
      ],
      today,
    );
    expect(stats).toEqual({
      held: 1,
      yearPence: 53_640,
      bundleSavingPence: 4_500,
      earnedSavingPence: 0,
    });
  });
  it("names a saving an earlier policy earned only while that policy is active (6.1b)", () => {
    const earned = policy({
      id: "home",
      product: "home",
      earnedBy: { policyId: "car", savingPence: 3_814 },
    });
    expect(overviewStats([policy({ id: "car" }), earned], today).earnedSavingPence).toBe(3_814);
    expect(
      overviewStats([policy({ id: "car", status: "lapsed" }), earned], today).earnedSavingPence,
    ).toBe(0);
  });
});

describe("carAndHome (6.1b)", () => {
  const home = policy({ id: "home", product: "home" });
  it("celebrates an active car and an active home, with the saving the stats name", () => {
    const policies = [policy({ id: "car" }), home];
    const stats = { ...overviewStats(policies, today), bundleSavingPence: 9_600 };
    expect(carAndHome(policies, stats, today)).toEqual({ savingPence: 9_600, savedOn: "both" });
  });
  it("names the product an earlier policy's saving came off", () => {
    const earnedHome = policy({
      id: "home",
      product: "home",
      earnedBy: { policyId: "car", savingPence: 3_814 },
    });
    const homeFirst = [policy({ id: "car" }), earnedHome];
    expect(carAndHome(homeFirst, overviewStats(homeFirst, today), today)).toEqual({
      savingPence: 3_814,
      savedOn: "home",
    });
    const earnedCar = policy({ id: "car", earnedBy: { policyId: "home", savingPence: 4_291 } });
    const carSecond = [earnedCar, home];
    expect(carAndHome(carSecond, overviewStats(carSecond, today), today)).toEqual({
      savingPence: 4_291,
      savedOn: "car",
    });
  });
  it("names no product when there is no saving", () => {
    const policies = [policy({ id: "car" }), home];
    expect(carAndHome(policies, overviewStats(policies, today), today)).toEqual({
      savingPence: 0,
      savedOn: null,
    });
  });
  it("doesn't celebrate one product, two of one product, or a lapsed half", () => {
    for (const policies of [
      [policy()],
      [home],
      [policy({ id: "car" }), policy({ id: "car2" })],
      [policy({ id: "car", status: "lapsed" }), home],
      [policy({ id: "car" }), policy({ id: "home", product: "home", status: "cancelled" })],
    ]) {
      expect(carAndHome(policies, overviewStats(policies, today), today)).toBeNull();
    }
  });
});

describe("pairRenewals (6.3e, Damion chose B: grouped under the home, 30 Nov 2026)", () => {
  it("pairs a policy with next year's, both still listed, and leaves the rest", () => {
    const thisYear = policy({ id: "home", product: "home" });
    const nextYear = policy({ id: "next", product: "home", renewalOfPolicyId: "home" });
    const car = policy({ id: "car" });
    const { pairs, rest } = pairRenewals([nextYear, thisYear, car]);
    expect(pairs).toEqual([{ thisYear, nextYear }]);
    expect(rest).toEqual([car]);
  });

  it("lists next year alone once this year has dropped off", () => {
    const nextYear = policy({ id: "next", renewalOfPolicyId: "gone" });
    expect(pairRenewals([nextYear])).toEqual({ pairs: [], rest: [nextYear] });
  });
});

describe("rowStatus", () => {
  it("names the year of a start that isn't this year's (6.3e: both years of a renewed home)", () => {
    expect(
      rowStatus(policy({ startsOn: "2027-03-14", endsOn: "2028-03-13" }), today),
    ).toMatchObject({
      label: "Starts 14 Mar 2027",
    });
    expect(
      rowStatus(policy({ startsOn: "2026-12-01", endsOn: "2027-11-30" }), today),
    ).toMatchObject({
      label: "Starts 1 Dec",
    });
  });

  it("says when next year starts once renewed (6.3e)", () => {
    expect(rowStatus(policy({ renewedStartsOn: "2027-03-14" }), today)).toMatchObject({
      tone: "success",
      label: "Active",
      date: "Renewed: starts 14 Mar 2027",
    });
  });

  it("says Active and when it renews: the day after cover ends", () => {
    expect(rowStatus(policy(), today)).toEqual({
      tone: "success",
      label: "Active",
      date: "Renews 14 Mar 2027",
    });
  });
  it("says when a policy starts later", () => {
    expect(rowStatus(policy({ startsOn: "2026-12-01", endsOn: "2027-11-30" }), today)).toEqual({
      tone: "success",
      label: "Starts 1 Dec",
      date: "Renews 1 Dec 2027",
    });
  });
  it("says Lapsed, in the warning style, with no date", () => {
    expect(rowStatus(policy({ status: "lapsed" }), today)).toEqual({
      tone: "warning",
      label: "Lapsed",
      date: null,
    });
  });
  it("says Cancelled, or Ended with the date", () => {
    expect(rowStatus(policy({ status: "cancelled" }), today)).toEqual({
      tone: "neutral",
      label: "Cancelled",
      date: null,
    });
    expect(rowStatus(policy({ startsOn: "2025-01-01", endsOn: "2025-12-31" }), today)).toEqual({
      tone: "neutral",
      label: "Ended",
      date: "Ended 31 Dec 2025",
    });
  });
});

describe("greetingLine", () => {
  it("is the weekday, day and month in London", () => {
    expect(greetingLine(new Date("2026-11-18T09:00:00Z"))).toBe("Wednesday 18 November");
    // Already Thursday in London (summer time) while UTC is still on Wednesday
    expect(greetingLine(new Date("2026-07-01T23:30:00Z"))).toBe("Thursday 2 July");
  });
});
