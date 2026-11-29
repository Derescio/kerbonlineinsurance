import { describe, expect, it } from "vite-plus/test";

import { longDay, shortDay } from "#/features/account/overview-model";

import { ukDateFormat } from "./uk-date";

// en-GB writes September as "Sept"; Kerb's dates say "Sep", as Figma's d MMM does (Damion, 6.3d)
describe("ukDateFormat", () => {
  it("says Sep, not Sept, and leaves every other month alone", () => {
    const format = ukDateFormat({
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    expect(format.format(new Date("2027-09-15T00:00:00Z"))).toBe("15 Sep 2027");
    expect(format.format(new Date("2027-06-15T00:00:00Z"))).toBe("15 Jun 2027");
  });

  it("is what the account pages' days use", () => {
    expect(longDay("2027-09-15")).toBe("15 Sep 2027");
    expect(shortDay("2027-09-01")).toBe("1 Sep");
  });
});
