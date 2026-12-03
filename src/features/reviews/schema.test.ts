import { describe, expect, it } from "vite-plus/test";

import {
  BODY_LONG,
  BODY_SHORT,
  RATING_REQUIRED,
  reasonLabel,
  REVIEW_REJECT_REASON_LABELS,
  reviewFields,
  TITLE_LONG,
  TITLE_SHORT,
} from "./schema";

import { reviewRejectReasons } from "#/server/db/schema/values";

describe("rejection reasons", () => {
  it("labels every code, and gives null for an unknown code or none", () => {
    expect(reviewRejectReasons.map((code) => REVIEW_REJECT_REASON_LABELS[code])).toEqual([
      "Contains personal details",
      "Offensive language",
      "Not about Kerb insurance",
      "Advertising or spam",
      "A photo isn’t suitable",
    ]);
    expect(reasonLabel("advertising")).toBe("Advertising or spam");
    expect(reasonLabel("whatever")).toBeNull();
    expect(reasonLabel(null)).toBeNull();
  });
});

const good = { rating: 4, tags: [], title: "Claim sorted fast", body: "x".repeat(20) };

function errorOf(input: Record<string, unknown>, field: string) {
  const result = reviewFields.safeParse({ ...good, ...input });
  if (result.success) return null;
  return result.error.issues.find((i) => i.path[0] === field)?.message ?? "(other field)";
}

describe("reviewFields", () => {
  it("refuses a rating of 0 or 6, and keeps 1 and 5", () => {
    expect(errorOf({ rating: 0 }, "rating")).toBe(RATING_REQUIRED);
    expect(errorOf({ rating: 6 }, "rating")).toBe(RATING_REQUIRED);
    expect(errorOf({ rating: undefined }, "rating")).toBe(RATING_REQUIRED);
    expect(errorOf({ rating: 1 }, "rating")).toBeNull();
    expect(errorOf({ rating: 5 }, "rating")).toBeNull();
  });

  it("measures the title after trimming: 3 to 80 characters", () => {
    expect(errorOf({ title: "  ab  " }, "title")).toBe(TITLE_SHORT);
    expect(errorOf({ title: "abc" }, "title")).toBeNull();
    expect(errorOf({ title: "a".repeat(80) }, "title")).toBeNull();
    expect(errorOf({ title: "a".repeat(81) }, "title")).toBe(TITLE_LONG);
    expect(reviewFields.parse({ ...good, title: "  Fine  " }).title).toBe("Fine");
  });

  it("measures the review after trimming: 20 to 2,000 characters, line breaks kept", () => {
    expect(errorOf({ body: "x".repeat(19) + "     " }, "body")).toBe(BODY_SHORT);
    expect(errorOf({ body: "x".repeat(20) }, "body")).toBeNull();
    expect(errorOf({ body: "x".repeat(2000) }, "body")).toBeNull();
    expect(errorOf({ body: "x".repeat(2001) }, "body")).toBe(BODY_LONG);
    const body = "First line here.\n\nSecond line here.";
    expect(reviewFields.parse({ ...good, body: `  ${body}  ` }).body).toBe(body);
  });

  it("keeps known tags in the list's order and refuses unknown or repeated ones", () => {
    expect(reviewFields.parse({ ...good, tags: ["claims", "price"] }).tags).toEqual([
      "price",
      "claims",
    ]);
    expect(reviewFields.parse({ ...good, tags: [] }).tags).toEqual([]);
    expect(errorOf({ tags: ["speed"] }, "tags")).not.toBeNull();
    expect(errorOf({ tags: ["price", "price"] }, "tags")).not.toBeNull();
  });
});
