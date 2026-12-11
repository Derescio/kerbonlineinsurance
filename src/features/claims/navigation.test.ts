import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { goAfterDetails, goAfterDocuments, goToSubmitted } from "./navigation";

// Where each claim step goes after a save (6.4, 6.5): full page loads, so the next step reads fresh

const assign = vi.fn();
vi.stubGlobal("window", { location: { assign } });
afterEach(() => assign.mockReset());

describe("claim step navigation", () => {
  it("step 2's Continue goes on to documents; Save and exit goes to the Claims centre", () => {
    goAfterDetails("details", "KRB-C-04821");
    goAfterDetails("exit", "KRB-C-04821");
    expect(assign.mock.calls).toEqual([
      ["/account/claims/KRB-C-04821/documents"],
      ["/account/claims?saved=draft"],
    ]);
  });

  it("step 3's Continue goes to review; Save and exit goes to the Claims centre", () => {
    goAfterDocuments("details", "KRB-C-04821");
    goAfterDocuments("exit", "KRB-C-04821");
    expect(assign.mock.calls).toEqual([
      ["/account/claims/KRB-C-04821/review"],
      ["/account/claims?saved=draft"],
    ]);
  });

  it("a submitted claim goes to its Submitted page", () => {
    goToSubmitted("KRB-C-04821");
    expect(assign).toHaveBeenCalledWith("/account/claims/KRB-C-04821/submitted");
  });
});
