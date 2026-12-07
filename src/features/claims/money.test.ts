import { describe, expect, it } from "vite-plus/test";

import { parsePounds, workingDaysFrom } from "./money";

// Money typed into the settlement dialog, and its default date (6.10, decision 14)

describe("parsePounds", () => {
  it.each([
    ["1,840.00", 184_000],
    ["£1840", 184_000],
    ["1840.5", 184_050],
    [" 250 ", 25_000],
    ["0", 0],
    ["0.01", 1],
  ])("%j is %d pence", (text, pence) => {
    expect(parsePounds(text)).toBe(pence);
  });

  it.each(["", "  ", "-5", "12.345", "abc", "1,84,0", "£", "1e3"])("%j is not money", (text) => {
    expect(parsePounds(text)).toBeNull();
  });
});

describe("workingDaysFrom", () => {
  it("skips the weekend", () => {
    expect(workingDaysFrom("2026-12-04", 3)).toBe("2026-12-09");
    expect(workingDaysFrom("2026-12-07", 3)).toBe("2026-12-10");
    expect(workingDaysFrom("2026-12-05", 1)).toBe("2026-12-07");
  });
});
