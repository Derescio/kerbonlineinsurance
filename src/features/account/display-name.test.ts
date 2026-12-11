import { describe, expect, it } from "vite-plus/test";

import { displayName } from "./display-name";

// The name the account shows (6.1c, preview check): the customer record's, when there is one
describe("displayName", () => {
  it("prefers the customer record's first and last name", () => {
    expect(displayName({ firstName: "Taurrean", lastName: "Allen" }, "John")).toBe(
      "Taurrean Allen",
    );
  });

  it("falls back to the sign-up name with no customer record", () => {
    expect(displayName(null, "John Smith")).toBe("John Smith");
  });

  it("falls back when the record's name is blank, and trims either", () => {
    expect(displayName({ firstName: " ", lastName: "" }, " John ")).toBe("John");
    expect(displayName({ firstName: " Maya ", lastName: "Patel " }, "x")).toBe("Maya Patel");
  });
});
