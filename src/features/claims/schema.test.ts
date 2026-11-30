import { describe, expect, it } from "vite-plus/test";

import { detailsDraftSchema, detailsSubmitSchema, incidentStepSchema } from "./schema";

const blank = { chips: {}, policeAttended: false, thirdParties: [] };

describe("claim step schemas (6.4)", () => {
  it("the incident step needs a policy reference and a known type", () => {
    expect(
      incidentStepSchema.safeParse({ policyReference: "KRB-123456", incidentType: "storm" })
        .success,
    ).toBe(true);
    expect(
      incidentStepSchema.safeParse({ policyReference: "KRB-123456", incidentType: "flood" })
        .success,
    ).toBe(false);
  });

  it("a draft accepts blanks but refuses 2,001 characters, a 201-character location, a 41-character police reference and 4 third parties", () => {
    expect(detailsDraftSchema.safeParse(blank).success).toBe(true);
    expect(detailsDraftSchema.safeParse({ ...blank, description: "x".repeat(2000) }).success).toBe(
      true,
    );
    expect(detailsDraftSchema.safeParse({ ...blank, description: "x".repeat(2001) }).success).toBe(
      false,
    );
    expect(detailsDraftSchema.safeParse({ ...blank, location: "x".repeat(201) }).success).toBe(
      false,
    );
    expect(
      detailsDraftSchema.safeParse({
        ...blank,
        policeAttended: true,
        policeReference: "x".repeat(41),
      }).success,
    ).toBe(false);
    const person = { name: "Sam Lee" };
    expect(
      detailsDraftSchema.safeParse({ ...blank, thirdParties: [person, person, person] }).success,
    ).toBe(true);
    expect(
      detailsDraftSchema.safeParse({ ...blank, thirdParties: [person, person, person, person] })
        .success,
    ).toBe(false);
  });

  it("refuses a malformed day and an off-quarter time", () => {
    expect(detailsDraftSchema.safeParse({ ...blank, day: "15/07/2026" }).success).toBe(false);
    expect(detailsDraftSchema.safeParse({ ...blank, time: "08:20" }).success).toBe(false);
    expect(detailsDraftSchema.safeParse({ ...blank, time: "08:45" }).success).toBe(true);
  });

  it("submit needs day, location and description", () => {
    const result = detailsSubmitSchema.safeParse(blank);
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path[0]);
    expect(paths).toEqual(expect.arrayContaining(["day", "location", "description"]));
    expect(
      detailsSubmitSchema.safeParse({
        ...blank,
        day: "2026-11-20",
        location: "A4 Bath Road, Reading",
        description: "Another car reversed into mine.",
      }).success,
    ).toBe(true);
  });

  it("a third party with every field blank is refused", () => {
    expect(
      detailsDraftSchema.safeParse({ ...blank, thirdParties: [{ name: " ", phone: "" }] }).success,
    ).toBe(false);
  });
});
