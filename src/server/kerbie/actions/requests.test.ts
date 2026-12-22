import { describe, expect, it } from "vite-plus/test";

import { policyChangeSchema } from "#/features/policy-changes/schema";
import type { StoredCarPolicy } from "#/server/data/policy-change-rows";

import {
  addonsAfter,
  buildRequest,
  fieldErrorsFrom,
  matchDriver,
  matchOccupation,
} from "./requests";

// Turning what the customer said into the engine's request (7.5, decisions 1 to 5)

const TODAY = "2026-12-16";

function car(
  drivers: { id: string; name: string; main?: boolean }[],
  extra: Partial<{ addons: string[] }> = {},
): StoredCarPolicy {
  return {
    policy: { coverLevel: "comprehensive", voluntaryExcessPence: 10_000 },
    driverNames: new Map(drivers.map((d) => [d.id, d.name])),
    driverRelationships: new Map(
      drivers.filter((d) => !d.main).map((d) => [d.id, "partner"] as const),
    ),
    addons: extra.addons ?? [],
  } as unknown as StoredCarPolicy;
}

const JANE = { id: "main", name: "Jane Carter", main: true };
const ALEX = { id: "alex", name: "Alex Carter" };

const OCCUPATIONS = [
  { key: "nurse", label: "Nurse" },
  { key: "nursery_nurse", label: "Nursery nurse" },
  { key: "agency_nurse", label: "Nurse (agency)" },
  { key: "teacher", label: "Teacher" },
  { key: "plumber", label: "Plumber" },
];

describe("matchDriver", () => {
  it("finds a named driver whatever the case and spacing", () => {
    expect(matchDriver(car([JANE, ALEX]), " alex ", "  CARTER ")).toEqual({ driverId: "alex" });
  });

  it("names the named drivers when no one matches", () => {
    expect(matchDriver(car([JANE, ALEX]), "Sam", "Lee")).toEqual({
      error: "check_details",
      fields: {
        lastName:
          "No named driver called Sam Lee. The named drivers are Alex Carter. Ask which one they mean.",
      },
    });
  });

  it("sends two drivers with the same name to the policy page", () => {
    const twin = { id: "alex2", name: "Alex Carter" };
    expect(matchDriver(car([JANE, ALEX, twin]), "Alex", "Carter")).toEqual({
      error: "refused",
      message: "Two named drivers are called that. This change needs the policy page.",
    });
  });

  it("never removes the main driver", () => {
    expect(matchDriver(car([JANE, ALEX]), "Jane", "Carter")).toEqual({
      error: "refused",
      message: "The main driver can't be removed. Point to the policy page or contact us.",
    });
  });

  it("removes a named driver who shares the main driver's name", () => {
    const namesake = { id: "jane2", name: "Jane Carter" };
    expect(matchDriver(car([JANE, namesake]), "Jane", "Carter")).toEqual({ driverId: "jane2" });
  });
});

describe("matchOccupation", () => {
  it("takes an exact label", () => {
    expect(matchOccupation("employed", "nurse", OCCUPATIONS)).toEqual({ key: "nurse" });
  });

  it("takes the one label that contains the words", () => {
    expect(matchOccupation("employed", "plumb", OCCUPATIONS)).toEqual({ key: "plumber" });
  });

  it("asks which when several labels contain the words", () => {
    expect(matchOccupation("self_employed", "nurs", OCCUPATIONS)).toEqual({
      fields: {
        occupation:
          "occupation: several jobs match: Nurse, Nursery nurse, Nurse (agency). Ask which one.",
      },
    });
  });

  it("asks again in other words when nothing matches", () => {
    expect(matchOccupation("employed", "astronaut", OCCUPATIONS)).toEqual({
      fields: {
        occupation: "occupation: no job matches astronaut. Ask for their job in other words.",
      },
    });
  });

  it("uses the status's own key when it isn't a job", () => {
    expect(matchOccupation("retired", "used to be a nurse", OCCUPATIONS)).toEqual({
      key: "retired",
    });
  });
});

describe("addonsAfter", () => {
  it("adds, removes and keeps each add-on once, sorted", () => {
    expect(addonsAfter(["motor_legal"], ["breakdown_uk"], [])).toEqual([
      "breakdown_uk",
      "motor_legal",
    ]);
    expect(addonsAfter(["breakdown_uk", "motor_legal"], [], ["motor_legal"])).toEqual([
      "breakdown_uk",
    ]);
    expect(addonsAfter(["breakdown_uk"], ["breakdown_uk"], [])).toEqual(["breakdown_uk"]);
  });
});

describe("buildRequest", () => {
  const context = { occupations: OCCUPATIONS, offeredAddons: ["breakdown_uk", "motor_legal"] };

  it("keeps the cover level and excess when changing add-ons", () => {
    expect(
      buildRequest("changeAddons", { add: ["breakdown_uk"], remove: [] }, car([JANE]), context),
    ).toEqual({
      change: {
        kind: "cover",
        coverLevel: "comprehensive",
        addons: ["breakdown_uk"],
        voluntaryExcessPence: 10_000,
      },
    });
  });

  it("refuses an add-on the policy doesn't offer", () => {
    expect(
      buildRequest("changeAddons", { add: ["motor_legal"], remove: [] }, car([JANE]), {
        ...context,
        offeredAddons: ["breakdown_uk"],
      }),
    ).toEqual({
      fields: { add: "add: Motor legal protection isn't available on this policy. Say so." },
    });
  });
});

describe("fieldErrorsFrom", () => {
  const driver = {
    firstName: "Alex",
    lastName: "Carter",
    dateOfBirth: "1996-03-14",
    relationship: "partner",
    employmentStatus: "employed" as const,
    occupation: "nurse",
    licenceType: "full_uk" as const,
    licenceDate: "2015-06-01",
    noClaimsOrConvictions: true,
  };
  const context = { occupations: OCCUPATIONS, offeredAddons: [] };

  function errorsFor(input: typeof driver) {
    const built = buildRequest("addDriver", input as never, car([JANE]), context);
    if (!("change" in built)) throw new Error("not built");
    const parsed = policyChangeSchema(TODAY).safeParse(built.change);
    if (parsed.success) throw new Error("parsed");
    return fieldErrorsFrom(parsed.error);
  }

  it("names the date of birth of a driver under 17, with the next step", () => {
    expect(
      errorsFor({ ...driver, dateOfBirth: "2011-01-01", licenceDate: "2015-06-01" }),
    ).toMatchObject({
      dateOfBirth: "Named drivers must be 17 or over. Ask the customer to check the date of birth.",
    });
  });

  it("names recent claims or convictions as the tool's own field", () => {
    expect(errorsFor({ ...driver, noClaimsOrConvictions: false })).toEqual({
      noClaimsOrConvictions:
        "Kerb can't add a driver with recent claims or convictions online. Offer contact us.",
    });
  });

  it("parses a valid driver", () => {
    const built = buildRequest("addDriver", driver as never, car([JANE]), context);
    if (!("change" in built)) throw new Error("not built");
    expect(policyChangeSchema(TODAY).safeParse(built.change).success).toBe(true);
  });
});
