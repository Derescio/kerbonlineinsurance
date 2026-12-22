import { describe, expect, it } from "vite-plus/test";

import { todayLine } from "./today-line";

// The date line (fix after 7.5): the limits are worked out here, so Kerbie only compares dates

describe("todayLine", () => {
  it("gives London's date and the birth dates for 17 and over 100", () => {
    expect(todayLine(new Date("2026-12-17T12:00:00Z"))).toBe(
      "Today is 17 Dec 2026. A driver born in 2008 or earlier is 17 or over, and one born in 2010 " +
        "or later is under 17; born in 2009, they're 17 or over only if born on or before 17 Dec 2009. " +
        "A driver born in 1924 or earlier is over 100; born in 1925, only if born on or before 17 Dec 1925.",
    );
  });

  it("uses the London day, not the UTC one", () => {
    expect(todayLine(new Date("2026-07-01T23:30:00Z"))).toMatch(
      /^Today is 2 Jul 2026\. .* on or before 2 Jul 2009\./,
    );
  });

  it("turns 29 Feb into 1 Mar in a year without one", () => {
    expect(todayLine(new Date("2028-02-29T12:00:00Z"))).toContain("on or before 1 Mar 2011.");
  });
});
