import { afterEach, describe, expect, it } from "vite-plus/test";

import { DIRECT } from "./acquisition";
import { captureVisit, resetVisitForTests, visitAcquisition } from "./visit";

afterEach(() => resetVisitForTests());

describe("the visit's acquisition", () => {
  it("before any capture it is DIRECT", () => {
    expect(visitAcquisition()).toEqual(DIRECT);
  });

  it("visitAcquisition returns what captureVisit sorted, and re-capturing is a no-op", () => {
    captureVisit({ search: "?utm_source=google&utm_medium=cpc", referrer: "", ownHost: "k" });
    expect(visitAcquisition()).toEqual({
      channel: "paid_search",
      platform: "google",
      campaign: null,
    });
    // A client navigation never re-sorts
    captureVisit({ search: "", referrer: "https://www.bing.com/", ownHost: "k" });
    expect(visitAcquisition().channel).toBe("paid_search");
  });
});
