import { describe, expect, it } from "vite-plus/test";

import { adminConsole, handlerConsole, noToolsConsole, uploaderConsole } from "./console.fixtures";
import { firstStaffPath } from "./landing";

// Where /staff and staff sign-in land (6.12, decision 3): the first tool the person can open.

describe("firstStaffPath", () => {
  it("sends a handler and an admin to claims", () => {
    expect(firstStaffPath(handlerConsole.nav)).toBe("/staff/claims");
    expect(firstStaffPath(adminConsole.nav)).toBe("/staff/claims");
  });

  it("sends a data uploader to imports", () => {
    expect(firstStaffPath(uploaderConsole.nav)).toBe("/staff/imports");
  });

  it("sends someone who can only moderate reviews there", () => {
    expect(firstStaffPath({ ...noToolsConsole.nav, reviews: { pending: 0 } })).toBe(
      "/admin/reviews",
    );
  });

  it("sends staff with no tools to claims, whose page says they have no access", () => {
    expect(firstStaffPath(noToolsConsole.nav)).toBe("/staff/claims");
  });
});
