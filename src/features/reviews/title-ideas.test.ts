import { describe, expect, it } from "vite-plus/test";

import { reviewTags } from "#/server/db/schema/values";

import { TITLE_MAX, TITLE_MIN } from "./schema";
import { GENERAL_IDEAS, TITLE_IDEAS, titleIdeas } from "./title-ideas";

// Title ideas (6.7b, decisions 1, 2 and 6)

describe("titleIdeas", () => {
  it("offers nothing until there's a rating", () => {
    expect(titleIdeas(null, ["claims"])).toEqual([]);
  });

  it("picks the band from the stars: 1–2 low, 3 middle, 4–5 high", () => {
    expect(titleIdeas(1, ["claims"])[0]).toBe("Claim took too long");
    expect(titleIdeas(2, ["claims"])[0]).toBe("Claim took too long");
    expect(titleIdeas(3, ["claims"])[0]).toBe("Claim took a while but got sorted");
    expect(titleIdeas(4, ["claims"])[0]).toBe("Claim sorted fast");
    expect(titleIdeas(5, ["claims"])[0]).toBe("Claim sorted fast");
  });

  it("leads with each tag's first idea in the tag list's order, whatever order they were picked", () => {
    expect(titleIdeas(4, ["claims", "price"])).toEqual([
      "Great price for the cover",
      "Claim sorted fast",
      "Cheaper than I expected",
    ]);
  });

  it("fills up with second ideas, then general ones", () => {
    expect(titleIdeas(4, ["claims"])).toEqual([
      "Claim sorted fast",
      "Claim handled well",
      "Really happy with Kerb",
    ]);
  });

  it("never offers more than 3", () => {
    expect(titleIdeas(1, [...reviewTags])).toEqual([
      "Too expensive for what you get",
      "Buying online was a struggle",
      "Hard to get help",
    ]);
  });

  it("offers the two general ideas when no tags are picked", () => {
    expect(titleIdeas(3, [])).toEqual(["Does the job", "Good, with room to improve"]);
  });

  it("keeps every idea a valid title, in sentence case with no full stop", () => {
    const all = [
      ...Object.values(TITLE_IDEAS).flatMap((bands) => Object.values(bands).flat()),
      ...Object.values(GENERAL_IDEAS).flat(),
    ];
    expect(all).toHaveLength(42);
    for (const idea of all) {
      expect(idea.length).toBeGreaterThanOrEqual(TITLE_MIN);
      expect(idea.length).toBeLessThanOrEqual(TITLE_MAX);
      expect(idea).not.toMatch(/\.$/);
      expect(idea[0]).toBe(idea[0]!.toUpperCase());
    }
  });
});
