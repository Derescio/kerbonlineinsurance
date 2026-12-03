import { describe, expect, it } from "vite-plus/test";

import { reviewStatusLine, shownAs } from "./review-model";

describe("shownAs", () => {
  it("is the first name and the last name's initial", () => {
    expect(shownAs("Jane", "Carter")).toBe("Jane C.");
    expect(shownAs(" jane ", " carter ")).toBe("jane C.");
  });

  it("is the first name alone when there's no last name", () => {
    expect(shownAs("Cher", "")).toBe("Cher");
    expect(shownAs("Cher", "  ")).toBe("Cher");
  });
});

describe("reviewStatusLine", () => {
  it("says a pending review is waiting for checks", () => {
    expect(
      reviewStatusLine({ status: "pending", publishedAt: null, moderationReason: null }),
    ).toEqual({ label: "Waiting for checks", tone: "info", detail: null });
  });

  it("dates a published review in London time", () => {
    expect(
      reviewStatusLine({
        status: "published",
        publishedAt: new Date("2026-10-05T23:30:00Z"),
        moderationReason: null,
      }),
    ).toEqual({ label: "Published 6 Oct 2026", tone: "success", detail: null });
  });

  it("gives a rejected review its reason's label, or the guidelines line", () => {
    expect(
      reviewStatusLine({
        status: "rejected",
        publishedAt: null,
        moderationReason: "personal_details",
      }),
    ).toEqual({ label: "Not published", tone: "warning", detail: "Contains personal details" });
    expect(
      reviewStatusLine({ status: "rejected", publishedAt: null, moderationReason: "whatever" })
        .detail,
    ).toBe("It didn’t meet our review guidelines.");
    expect(
      reviewStatusLine({ status: "rejected", publishedAt: null, moderationReason: null }),
    ).toEqual({
      label: "Not published",
      tone: "warning",
      detail: "It didn’t meet our review guidelines.",
    });
  });
});
