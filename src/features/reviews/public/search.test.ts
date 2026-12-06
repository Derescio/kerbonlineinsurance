import { describe, expect, it } from "vite-plus/test";

import { parseReviewsSearch } from "./search";

describe("parseReviewsSearch", () => {
  it("keeps product, stars and tag", () => {
    expect(parseReviewsSearch({ product: "home", stars: 4, tag: "claims" })).toEqual({
      product: "home",
      stars: 4,
      tag: "claims",
    });
  });

  it('drops stars=9, product=business, tag=nope and stars="abc"', () => {
    expect(parseReviewsSearch({ product: "business", stars: 9, tag: "nope" })).toEqual({});
    expect(parseReviewsSearch({ stars: "abc" })).toEqual({});
    expect(parseReviewsSearch({ stars: 2.5 })).toEqual({});
    expect(parseReviewsSearch({ tag: "toString" })).toEqual({});
  });

  it("accepts stars as a number or a one-digit string", () => {
    expect(parseReviewsSearch({ stars: 1 })).toEqual({ stars: 1 });
    expect(parseReviewsSearch({ stars: "5" })).toEqual({ stars: 5 });
  });
});
