import { describe, expect, it } from "vite-plus/test";

import { pageIdOf } from "./page-ids";

// The page a question came from, as a route id and never a URL (7.3, decision 3)

describe("pageIdOf", () => {
  it("accepts real route ids", () => {
    expect(pageIdOf("/_site/")).toBe("/_site/");
    expect(pageIdOf("/_site/reviews")).toBe("/_site/reviews");
    expect(pageIdOf("/account_/policies_/$reference")).toBe("/account_/policies_/$reference");
  });

  it("turns URLs, unknown ids and junk into null", () => {
    expect(pageIdOf("/account/policies/KRB-123")).toBeNull();
    expect(pageIdOf("/_site/reviews?x=1")).toBeNull();
    expect(pageIdOf("/nowhere")).toBeNull();
    expect(pageIdOf("x".repeat(201))).toBeNull();
    expect(pageIdOf(42)).toBeNull();
    expect(pageIdOf(undefined)).toBeNull();
  });

  it("never accepts the root", () => {
    expect(pageIdOf("__root__")).toBeNull();
    expect(pageIdOf("/__root__")).toBeNull();
  });
});
