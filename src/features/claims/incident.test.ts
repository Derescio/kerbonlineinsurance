import { describe, expect, it } from "vite-plus/test";

import {
  chipLabel,
  chipsFor,
  fromIncidentAt,
  incidentDayBounds,
  incidentHint,
  incidentLabel,
  type ClaimProduct,
  incidentTypesFor,
  policeLabel,
  thirdPartyChip,
  toIncidentAt,
} from "./incident";

describe("incident types (6.4, decision 2)", () => {
  it("car offers collision, theft, glass and other; home offers its six, in order", () => {
    expect(incidentTypesFor("car")).toEqual(["collision", "theft", "glass", "other"]);
    expect(incidentTypesFor("home")).toEqual([
      "escape_of_water",
      "fire",
      "theft",
      "storm",
      "accidental_damage",
      "other",
    ]);
  });

  it("theft reads 'Burglary or theft' on home and 'Theft or attempted theft' on car", () => {
    expect(incidentLabel("home", "theft")).toBe("Burglary or theft");
    expect(incidentLabel("car", "theft")).toBe("Theft or attempted theft");
    expect(incidentLabel("car", "collision")).toBe("Collision or vehicle damage");
    expect(incidentLabel("car", "glass")).toBe("Glass damage");
    expect(incidentHint("car", "glass")).toBe("Windscreen, window or sunroof.");
    expect(incidentHint("home", "escape_of_water")).toBeTruthy();
    expect(incidentLabel("car", "other")).toBe("Something else");
    expect(incidentLabel("home", "escape_of_water")).toBe("Escape of water");
  });

  it("each product has its three chips, and its third-party chip", () => {
    expect(chipsFor("car")).toEqual(["rearEnded", "otherVehicleInvolved", "injuries"]);
    expect(chipsFor("home")).toEqual([
      "someoneElseResponsible",
      "homeUninhabitable",
      "emergencyRepairsDone",
    ]);
    expect(thirdPartyChip("car")).toBe("otherVehicleInvolved");
    expect(thirdPartyChip("home")).toBe("someoneElseResponsible");
    expect(chipLabel("car", "rearEnded")).toBe("Rear-ended");
    expect(chipLabel("car", "otherVehicleInvolved")).toBe("Another vehicle involved");
    expect(chipLabel("home", "homeUninhabitable")).toBe("I can't live in my home");
    expect(policeLabel("car")).toBe("The police attended");
    expect(policeLabel("home")).toBe("I've reported it to the police");
  });
});

describe("incident days", () => {
  it("day bounds: starts_on to today; ends_on when cover ended before today", () => {
    expect(
      incidentDayBounds({ startsOn: "2026-03-01", endsOn: "2027-02-28", today: "2026-11-30" }),
    ).toEqual({ min: "2026-03-01", max: "2026-11-30" });
    expect(
      incidentDayBounds({ startsOn: "2025-11-01", endsOn: "2026-10-31", today: "2026-11-30" }),
    ).toEqual({ min: "2025-11-01", max: "2026-10-31" });
  });

  it("toIncidentAt uses London time, including across the clocks change (30 Mar 2026), and 12:00 with no time", () => {
    expect(toIncidentAt("2026-01-15", "08:30").toISOString()).toBe("2026-01-15T08:30:00.000Z");
    expect(toIncidentAt("2026-07-15", "08:30").toISOString()).toBe("2026-07-15T07:30:00.000Z");
    expect(toIncidentAt("2026-03-30", "00:15").toISOString()).toBe("2026-03-29T23:15:00.000Z");
    expect(toIncidentAt("2026-07-15", null).toISOString()).toBe("2026-07-15T11:00:00.000Z");
  });

  it("fromIncidentAt reads a stored moment back as its London day and time", () => {
    expect(fromIncidentAt(new Date("2026-07-15T07:30:00Z"))).toEqual({
      day: "2026-07-15",
      time: "08:30",
    });
    expect(fromIncidentAt(new Date("2026-03-29T23:15:00Z"))).toEqual({
      day: "2026-03-30",
      time: "00:15",
    });
  });
});

describe("incidentLabel on a product the app doesn't sell (6.10, found by the E2E on dev)", () => {
  it("falls back to car's or home's label instead of throwing", () => {
    const business = "business" as ClaimProduct;
    expect(incidentLabel(business, "theft")).toBe(incidentLabel("car", "theft"));
    expect(incidentLabel(business, "other")).toBe(incidentLabel("car", "other"));
  });
});
