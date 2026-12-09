import { describe, expect, it } from "vite-plus/test";

import { changeSummary } from "./summary";

describe("changeSummary (6.11b)", () => {
  it("names each kind in one line", () => {
    expect(
      changeSummary(
        {
          kind: "car_replaced",
          catalogueVariantId: "x",
          registration: "MA22 AMG",
          currentMileage: 9_000,
        },
        { car: "Mercedes-AMG A 45 S" },
      ),
    ).toBe("Replace car with Mercedes-AMG A 45 S");
    expect(
      changeSummary({
        kind: "address",
        postcode: "m14 5ab",
        addressLine1: "1 High Street",
        overnightLocation: "driveway",
      } as never),
    ).toBe("Move to M14");
    expect(
      changeSummary({
        kind: "cover",
        coverLevel: "plus",
        addons: [],
        voluntaryExcessPence: 0,
      }),
    ).toBe("Change cover to Plus");
    expect(
      changeSummary({
        kind: "home_contents",
        contentsValuePence: 18_000_000,
        valuablesPence: 500_000,
      }),
    ).toBe("Contents to £180,000");
    expect(
      changeSummary({ kind: "driver_removed", driverId: "d" }, { removedDriver: "Joy Okafor" }),
    ).toBe("Remove driver: Joy Okafor");
  });
});
