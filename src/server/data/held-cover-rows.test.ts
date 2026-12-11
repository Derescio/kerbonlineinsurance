import { describe, expect, it } from "vite-plus/test";

import { matchHeld, type CarFacts, type HeldItem, type HomeFacts } from "./held-cover-rows";

// Cover a customer already holds (6.1c, decision 1): the pure matcher.

const tesla: CarFacts = {
  product: "car",
  registration: null,
  catalogueVariantId: "tesla-1",
  make: "Tesla",
  model: "Model 3",
  variant: "RWD",
  year: 2024,
};
const home: HomeFacts = { product: "home", addressLine1: "14 Alder Road", postcode: "LS6 2AB" };

function heldCar(facts: Partial<CarFacts> = {}, policyReference = "KRB-755706"): HeldItem {
  return { policyReference, facts: { ...tesla, ...facts } };
}

describe("matchHeld", () => {
  it("same plate is a registration match", () => {
    const match = matchHeld(
      { ...tesla, registration: "kr23-pzx" },
      [heldCar({ registration: "KR23 PZX" })],
      "purchase",
    );
    expect(match).toEqual({
      kind: "registration",
      policyReference: "KRB-755706",
      product: "car",
      label: "2024 Tesla Model 3 RWD",
    });
  });

  it("different plates are two cars", () => {
    const held = [heldCar({ registration: "KR23 PZX" })];
    expect(matchHeld({ ...tesla, registration: "AB12 CDE" }, held, "save")).toBeNull();
    expect(matchHeld({ ...tesla, registration: "AB12 CDE" }, held, "purchase")).toBeNull();
  });

  it("no plate on the quote car, same model: model match at save and purchase", () => {
    for (const held of [[heldCar()], [heldCar({ registration: "KR23 PZX" })]]) {
      expect(matchHeld(tesla, held, "save")?.kind).toBe("model");
      expect(matchHeld(tesla, held, "purchase")?.kind).toBe("model");
    }
  });

  it("plate on the quote car, none on the held car: model match at save, none at purchase", () => {
    const car = { ...tesla, registration: "AB12 CDE" };
    expect(matchHeld(car, [heldCar()], "save")?.kind).toBe("model");
    expect(matchHeld(car, [heldCar()], "purchase")).toBeNull();
  });

  it("a confirmed registration against a held car without one is no match", () => {
    const car = { ...tesla, registration: "AB12 CDE", registrationConfirmed: true };
    expect(matchHeld(car, [heldCar()], "save")).toBeNull();
  });

  it("catalogue ids differ: no model match", () => {
    expect(matchHeld(tesla, [heldCar({ catalogueVariantId: "tesla-2" })], "save")).toBeNull();
  });

  it("a different year or variant is no model match", () => {
    expect(
      matchHeld(tesla, [heldCar({ year: 2023, catalogueVariantId: null })], "save"),
    ).toBeNull();
    expect(
      matchHeld(tesla, [heldCar({ variant: "Long Range", catalogueVariantId: null })], "save"),
    ).toBeNull();
  });

  it("home matches on address and postcode", () => {
    const match = matchHeld(
      { product: "home", addressLine1: "  14 Alder Road ", postcode: "ls6 2ab" },
      [
        {
          policyReference: "KRB-100200",
          facts: { ...home, addressLine1: "14 alder road", postcode: "LS62AB" },
        },
      ],
      "save",
    );
    expect(match).toEqual({
      kind: "address",
      policyReference: "KRB-100200",
      product: "home",
      label: "14 alder road",
    });
    expect(
      matchHeld(
        { ...home, addressLine1: "16 Alder Road" },
        [{ policyReference: "KRB-100200", facts: home }],
        "save",
      ),
    ).toBeNull();
  });

  it("a car never matches a home", () => {
    expect(matchHeld(home, [heldCar()], "save")).toBeNull();
    expect(matchHeld(tesla, [{ policyReference: "KRB-100200", facts: home }], "save")).toBeNull();
  });

  it("a definite match wins over a model match", () => {
    const match = matchHeld(
      { ...tesla, registration: "KR23 PZX" },
      [heldCar({}, "KRB-000001"), heldCar({ registration: "KR23PZX" }, "KRB-000002")],
      "save",
    );
    expect(match).toMatchObject({ kind: "registration", policyReference: "KRB-000002" });
  });
});
