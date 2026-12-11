import { describe, expect, it } from "vite-plus/test";

import { CANT_CHANGE_ONLINE } from "#/features/policy-changes/copy";

import {
  cancellationQuote,
  coolingOffLastDay,
  monthlyEndDays,
  type CancellationFacts,
} from "./cancellation";

// 6.3d decisions 2 to 4: cooling-off, the end days a policy offers and the refund

const annual: CancellationFacts = {
  purchasedOn: "2026-11-01",
  startsOn: "2026-11-01",
  endsOn: "2027-10-31",
  plan: "annual",
  priceAfterPence: 73_000,
  paidPence: 70_000,
  hasClaim: false,
  instalments: [],
};

const monthly: CancellationFacts = {
  ...annual,
  plan: "monthly",
  paidPence: 6_500,
  instalments: [
    { dueOn: "2026-11-01", status: "succeeded" },
    { dueOn: "2026-12-01", status: "scheduled" },
    { dueOn: "2027-01-01", status: "scheduled" },
    { dueOn: "2027-02-01", status: "scheduled" },
  ],
};

describe("cancellation maths", () => {
  it("the 14th day after purchase is cooling-off, the 15th isn't", () => {
    expect(coolingOffLastDay("2026-11-01")).toBe("2026-11-15");
    expect(coolingOffLastDay("2026-12-25")).toBe("2027-01-08");

    const day14 = cancellationQuote(annual, "2027-03-01", "2026-11-15");
    expect(day14).toEqual({
      coolingOff: true,
      endsOn: "2026-11-15",
      endDays: null,
      refundPence: 70_000,
      unusedDays: 350,
    });
    const day15 = cancellationQuote(annual, "2026-11-16", "2026-11-16");
    expect(day15).toMatchObject({ coolingOff: false, endsOn: "2026-11-16" });
    // The purchase day itself is inside
    expect(cancellationQuote(annual, "2026-11-01", "2026-11-01")).toMatchObject({
      coolingOff: true,
    });
  });

  it("a policy not started yet refunds everything, whatever the date asked", () => {
    const later = {
      ...annual,
      purchasedOn: "2026-10-01",
      startsOn: "2026-12-01",
      endsOn: "2027-11-30",
    };
    // Bought 2 months ago, so out of the 14 days, but its cover hasn't begun
    expect(cancellationQuote(later, "2027-05-01", "2026-11-28")).toEqual({
      coolingOff: true,
      endsOn: "2026-11-28",
      endDays: null,
      refundPence: 70_000,
      unusedDays: 367,
    });
  });

  it("annual: the refund for the days after the end day, pro-rata on the term, leap year included", () => {
    // 2026-11-01 to 2027-10-31 is 365 days; ending 2027-04-30 leaves 184
    expect(cancellationQuote(annual, "2027-04-30", "2027-01-10")).toEqual({
      coolingOff: false,
      endsOn: "2027-04-30",
      endDays: null,
      refundPence: Math.round((73_000 * 184) / 365),
      unusedDays: 184,
    });
    // 2027-06-01 to 2028-05-31 holds 29 Feb 2028: 366 days; ending 2027-12-31 leaves 152
    const leap = {
      ...annual,
      purchasedOn: "2027-06-01",
      startsOn: "2027-06-01",
      endsOn: "2028-05-31",
    };
    expect(cancellationQuote(leap, "2027-12-31", "2027-09-01")).toMatchObject({
      refundPence: Math.round((73_000 * 152) / 366),
      unusedDays: 152,
    });
  });

  it("annual: ending on the policy's last day refunds 0", () => {
    expect(cancellationQuote(annual, "2027-10-31", "2027-01-10")).toMatchObject({
      endsOn: "2027-10-31",
      refundPence: 0,
      unusedDays: 0,
    });
    // Outside the term, or in the past, isn't offered
    expect(cancellationQuote(annual, "2027-11-01", "2027-01-10")).toEqual({
      refused: CANT_CHANGE_ONLINE,
    });
    expect(cancellationQuote(annual, "2027-01-09", "2027-01-10")).toEqual({
      refused: CANT_CHANGE_ONLINE,
    });
  });

  it("monthly: the end days are each month's last paid-for day, then the policy's end, and refund 0", () => {
    expect(monthlyEndDays(monthly.instalments, "2026-11-20", "2027-10-31")).toEqual([
      "2026-11-30",
      "2026-12-31",
      "2027-01-31",
      "2027-10-31",
    ]);
    // The day before an instalment due tomorrow is today: still a paid-for day
    expect(monthlyEndDays(monthly.instalments, "2026-11-30", "2027-10-31")[0]).toBe("2026-11-30");
    // A paid-through day already past isn't offered
    expect(monthlyEndDays(monthly.instalments, "2026-12-05", "2027-10-31")).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-10-31",
    ]);
    expect(cancellationQuote(monthly, "2026-12-31", "2026-11-20")).toEqual({
      coolingOff: false,
      endsOn: "2026-12-31",
      endDays: ["2026-11-30", "2026-12-31", "2027-01-31", "2027-10-31"],
      refundPence: 0,
      unusedDays: 304,
    });
  });

  it("monthly: a day that isn't a month end is refused", () => {
    expect(cancellationQuote(monthly, "2026-12-15", "2026-11-20")).toEqual({
      refused: CANT_CHANGE_ONLINE,
    });
  });

  it("a refund is never more than was paid for the policy", () => {
    // Re-rated dearer than it was bought (an age band, a change of tables)
    const dearer = { ...annual, priceAfterPence: 200_000, paidPence: 70_000 };
    expect(cancellationQuote(dearer, "2026-12-01", "2026-11-20")).toMatchObject({
      refundPence: 70_000,
    });
  });

  it("applying: a monthly end day is honoured once the next instalment has been taken", () => {
    const taken = {
      ...monthly,
      instalments: monthly.instalments.map((i) =>
        i.dueOn === "2027-01-01" ? { ...i, status: "succeeded" } : i,
      ),
    };
    // Confirmed for 31 Dec; the job runs on 1 Jan, after Stripe has taken January's
    expect(cancellationQuote(taken, "2026-12-31", "2026-12-31")).toEqual({
      refused: CANT_CHANGE_ONLINE,
    });
    expect(cancellationQuote(taken, "2026-12-31", "2026-12-31", { applying: true })).toMatchObject({
      coolingOff: false,
      endsOn: "2026-12-31",
      refundPence: 0,
    });
  });

  it("a claim makes every refund 0, cooling-off too", () => {
    const claimed = { ...annual, hasClaim: true };
    expect(cancellationQuote(claimed, "2026-11-05", "2026-11-05")).toMatchObject({
      coolingOff: true,
      refundPence: 0,
    });
    expect(cancellationQuote(claimed, "2027-04-30", "2027-01-10")).toMatchObject({
      coolingOff: false,
      refundPence: 0,
    });
  });
});
