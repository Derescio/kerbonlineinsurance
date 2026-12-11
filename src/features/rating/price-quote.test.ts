import { describe, expect, it } from "vite-plus/test";

import { businessV1 } from "#/server/reference/rating/business-v1";
import { carV1 } from "#/server/reference/rating/car-v1";
import { homeV1 } from "#/server/reference/rating/home-v1";

import {
  priceQuote,
  splitBundleDiscount,
  withSingleItemSaving,
  type QuoteItemRequest,
} from "./price-quote";
import {
  businessInputs,
  carInputs,
  flatBusiness,
  flatCar,
  flatHome,
  homeInputs,
} from "./test-tables";
import type { CarInputs, HomeInputs, RatingData } from "./types";

const carItem = (
  tables: RatingData = carV1,
  inputs: CarInputs = carInputs(),
  coverLevel: QuoteItemRequest["coverLevel"] = "comprehensive",
): QuoteItemRequest => ({ product: "car", inputs, tables, coverLevel, addons: [] });
const homeItem = (
  tables: RatingData = homeV1,
  inputs: HomeInputs = homeInputs(),
): QuoteItemRequest => ({
  product: "home",
  inputs,
  tables,
  coverLevel: "comprehensive",
  addons: [],
});

// Flat tables priced to a round figure: car base × 1 = base; home 240 × buildings rate × 1
const carAt = (pence: number) => flatCar({ parameters: { base_rate_pence: pence } });
const homeAt = (buildingsRate: number, min?: number) =>
  flatHome({
    parameters: {
      buildings_rate_pence: buildingsRate,
      contents_rate_pence: 0,
      ...(min === undefined ? {} : { min_premium_pence: min }),
    },
  });

function expectSums(quote: ReturnType<typeof priceQuote>) {
  expect(quote.subtotalPence - quote.bundleDiscountPence + quote.feesPence + quote.iptPence).toBe(
    quote.totalPence,
  );
  const items = quote.items.flatMap((i) => (i.selected ? [i.selected.totalPence] : []));
  expect(items.reduce((a, b) => a + b, 0)).toBe(quote.totalPence);
}

describe("splitBundleDiscount", () => {
  it("splits in proportion", () => {
    // (60000 + 30000) × 0.08 = 7200; home 7200 × 30000 / 90000 = 2400; car takes 7200 − 2400 = 4800
    const split = splitBundleDiscount(
      [
        { product: "car", premiumPence: 60_000 },
        { product: "home", premiumPence: 30_000 },
      ],
      0.08,
    );
    expect(split.get("car")).toBe(4_800);
    expect(split.get("home")).toBe(2_400);
  });

  it("gives nothing when there's nothing to discount", () => {
    expect(splitBundleDiscount([], 0.08).size).toBe(0);
    const zero = splitBundleDiscount(
      [
        { product: "car", premiumPence: 0 },
        { product: "home", premiumPence: 0 },
      ],
      0.08,
    );
    expect([...zero.values()]).toEqual([0, 0]);
  });

  it("gives the leftover penny to the larger item", () => {
    // 50000 × 0.08 = 4000; home round(4000 × 16667 / 50000) = round(1333.36) = 1333; car 2667
    const split = splitBundleDiscount(
      [
        { product: "car", premiumPence: 33_333 },
        { product: "home", premiumPence: 16_667 },
      ],
      0.08,
    );
    expect(split.get("car")).toBe(2_667);
    expect(split.get("home")).toBe(1_333);
  });
});

describe("priceQuote", () => {
  it("bundles car and home: discount, then IPT on what's left", () => {
    // car 33333; home 166.67 × 100 = 16667 (rebuild £166,670, contents rated at 0)
    const quote = priceQuote([
      carItem(carAt(33_333)),
      homeItem(homeAt(100), homeInputs({ rebuildCostPence: 16_667_000 })),
    ]);
    const [car, home] = quote.items;
    // shares 2667 and 1333 (above); car IPT round(30666 × 0.12) = 3680; home round(15334 × 0.12) = 1840
    expect(car!.selected).toMatchObject({
      premiumPence: 33_333,
      discountPence: 2_667,
      iptPence: 3_680,
    });
    expect(home!.selected).toMatchObject({
      premiumPence: 16_667,
      discountPence: 1_333,
      iptPence: 1_840,
    });
    // totals: 30666 + 3680 = 34346; 15334 + 1840 = 17174; together 51520
    expect(car!.selected!.totalPence).toBe(34_346);
    expect(home!.selected!.totalPence).toBe(17_174);
    expect(quote).toMatchObject({
      subtotalPence: 50_000,
      bundleDiscountPence: 4_000,
      feesPence: 0,
      iptPence: 5_520,
      totalPence: 51_520,
    });
    expectSums(quote);
  });

  it("lets the discount take a premium at the minimum below it", () => {
    // home 240 × 10 = 2400, raised to the 12000 minimum; car 60000; discount round(72000 × 0.08) = 5760
    // home share round(5760 × 12000 / 72000) = 960 → 11040; IPT round(11040 × 0.12) = 1324.8 → 1325
    const quote = priceQuote([carItem(carAt(60_000)), homeItem(homeAt(10, 12_000))]);
    const home = quote.items[1]!.selected!;
    expect(home.premiumPence).toBe(12_000);
    expect(home.discountPence).toBe(960);
    expect(home.iptPence).toBe(1_325);
    expectSums(quote);
  });

  it("has no bundle unless car and home are both quoted", () => {
    const referredHome = homeInputs({ pastClaims: 3 });
    const a = priceQuote([carItem(carAt(60_000)), homeItem(homeAt(125), referredHome)]);
    expect(a.bundleDiscountPence).toBe(0);
    expect(a.items[1]).toMatchObject({
      outcome: "referred",
      reasonCode: "past_claims",
      selected: null,
    });
    // A referred item adds nothing: the car alone, 60000 + round(60000 × 0.12) = 67200
    expect(a.totalPence).toBe(67_200);

    const b = priceQuote([
      carItem(carAt(60_000), carInputs({ pastClaims: 3 })),
      homeItem(homeAt(125)),
    ]);
    expect(b.bundleDiscountPence).toBe(0);
    expectSums(b);
  });

  it("has no bundle for one product, or for business with home", () => {
    expect(priceQuote([carItem()]).bundleDiscountPence).toBe(0);
    expect(
      priceQuote([
        homeItem(),
        {
          product: "business",
          inputs: businessInputs(),
          tables: businessV1,
          coverLevel: "comprehensive",
          addons: [],
        },
      ]).bundleDiscountPence,
    ).toBe(0);
  });

  it("refers a chosen tier above the maximum, and quotes one that fits", () => {
    // base 700000 × comprehensive 1 = 700000 > max 600000; essential 700000 × 0.8 = 560000 fits
    const tables = flatCar({
      parameters: { base_rate_pence: 700_000 },
      tiers: { essential: 0.8, comprehensive: 1, plus: 1.2 },
    });
    expect(priceQuote([carItem(tables)]).items[0]).toMatchObject({
      outcome: "referred",
      reasonCode: "premium_above_max",
      selected: null,
    });
    expect(
      priceQuote([carItem(tables, carInputs(), "essential")]).items[0]!.selected!.premiumPence,
    ).toBe(560_000);
  });

  describe("an underwriter's loading and approval (6.11, decision 12)", () => {
    const tiers = { essential: 0.8, comprehensive: 1, plus: 1.25 };

    it("a loading multiplies every level's premium, rounded once", () => {
      const tables = flatCar({ parameters: { base_rate_pence: 50_001 }, tiers });
      const loaded = priceQuote([{ ...carItem(tables), loadingPercent: 20 }]).items[0]!;
      // round(50001 × 1.2 × tier): 48001, 60001, 75002
      expect(loaded.options.map((o) => o.annualPremiumPence)).toEqual([48_001, 60_001, 75_002]);
      expect(loaded.selected!.premiumPence).toBe(60_001);
    });

    it("the loading is listed as a factor", () => {
      const loaded = priceQuote([{ ...carItem(carAt(50_000)), loadingPercent: 20 }]).items[0]!;
      expect(loaded.factors.at(-1)).toEqual({
        factor: "underwriter_loading",
        inputValue: "+20%",
        multiplier: 1.2,
      });
      const none = priceQuote([{ ...carItem(carAt(50_000)), loadingPercent: 0 }]).items[0]!;
      expect(none.factors.some((f) => f.factor === "underwriter_loading")).toBe(false);
    });

    it("add-ons don't carry the loading", () => {
      const plain = priceQuote([{ ...carItem(), addons: ["breakdown"] }]).items[0]!;
      const loaded = priceQuote([{ ...carItem(), addons: ["breakdown"], loadingPercent: 50 }])
        .items[0]!;
      expect(loaded.addons).toEqual(plain.addons);
      expect(loaded.selected!.addonsPence).toBe(plain.selected!.addonsPence);
    });

    it("the minimum premium still applies after a loading", () => {
      const tables = flatCar({ parameters: { base_rate_pence: 1_000, min_premium_pence: 20_000 } });
      const loaded = priceQuote([{ ...carItem(tables), loadingPercent: 10 }]).items[0]!;
      expect(loaded.selected!.premiumPence).toBe(20_000);
    });

    it("loading outside 0–100 throws", () => {
      expect(() => priceQuote([{ ...carItem(), loadingPercent: 101 }])).toThrow();
      expect(() => priceQuote([{ ...carItem(), loadingPercent: -1 }])).toThrow();
      expect(() => priceQuote([{ ...carItem(), loadingPercent: 2.5 }])).toThrow();
    });

    it("underwriterApproved quotes a referred risk", () => {
      const referred = carItem(carV1, carInputs({ pastClaims: 3 }));
      expect(priceQuote([referred]).items[0]!.outcome).toBe("referred");
      const approved = priceQuote([{ ...referred, underwriterApproved: true }]).items[0]!;
      expect(approved).toMatchObject({ outcome: "quoted", reasonCode: null });
      expect(approved.selected).not.toBeNull();
    });

    it("underwriterApproved lifts premium_above_max", () => {
      const tables = flatCar({ parameters: { base_rate_pence: 700_000 }, tiers });
      const approved = priceQuote([{ ...carItem(tables), underwriterApproved: true }]).items[0]!;
      expect(approved.outcome).toBe("quoted");
      expect(approved.selected!.premiumPence).toBe(700_000);
    });

    it("an approval accepts a hit at or below its figure (6.11b)", () => {
      const a45 = carItem(
        carV1,
        carInputs({ vehicle: { ...carInputs().vehicle, insuranceGroup: 47 } }),
      );
      expect(priceQuote([a45]).items[0]!.outcome).toBe("referred");
      const approved = priceQuote([
        { ...a45, approvals: [{ reason: "high_insurance_group", driver: null, maxFigure: 47 }] },
      ]).items[0]!;
      expect(approved).toMatchObject({ outcome: "quoted", reasonCode: null });
    });

    it("a higher figure refers again (6.11b)", () => {
      const a45 = carItem(
        carV1,
        carInputs({ vehicle: { ...carInputs().vehicle, insuranceGroup: 47 } }),
      );
      const item = priceQuote([
        { ...a45, approvals: [{ reason: "high_insurance_group", driver: null, maxFigure: 45 }] },
      ]).items[0]!;
      expect(item).toMatchObject({ outcome: "referred", reasonCode: "high_insurance_group" });
    });

    it("an approval for another driver doesn't accept (6.11b)", () => {
      const old = { age: 81, licenceYears: 50, occupation: "retired", noClaimsYears: 9 };
      const item = carItem(carV1, carInputs({ namedDrivers: [{ ...old, age: 30 }, old] }));
      const result = priceQuote([
        { ...item, approvals: [{ reason: "driver_age", driver: 1, maxFigure: 81 }] },
      ]).items[0]!;
      expect(result).toMatchObject({ outcome: "referred", reasonCode: "driver_age", driver: 2 });
    });

    it("an approval accepts only its own rule; the next one still refers (6.11b)", () => {
      const both = carItem(
        carV1,
        carInputs({ vehicle: { ...carInputs().vehicle, insuranceGroup: 47 }, pastClaims: 3 }),
      );
      const one = priceQuote([
        { ...both, approvals: [{ reason: "high_insurance_group", driver: null, maxFigure: 47 }] },
      ]).items[0]!;
      expect(one).toMatchObject({ outcome: "referred", reasonCode: "past_claims" });
      const two = priceQuote([
        {
          ...both,
          approvals: [
            { reason: "high_insurance_group", driver: null, maxFigure: 47 },
            { reason: "past_claims", driver: null, maxFigure: 3 },
          ],
        },
      ]).items[0]!;
      expect(two.outcome).toBe("quoted");
    });

    it("declines are never accepted (6.11b)", () => {
      const pricey = carItem(
        carV1,
        carInputs({ vehicle: { ...carInputs().vehicle, valuePence: 15_000_000 } }),
      );
      const item = priceQuote([
        {
          ...pricey,
          approvals: [{ reason: "vehicle_value_too_high", driver: null, maxFigure: null }],
        },
      ]).items[0]!;
      expect(item).toMatchObject({ outcome: "declined", reasonCode: "vehicle_value_too_high" });
    });

    it("an approval of premium_above_max lifts the maximum (6.11b)", () => {
      const tables = flatCar({ parameters: { base_rate_pence: 700_000 }, tiers });
      expect(priceQuote([carItem(tables)]).items[0]!.reasonCode).toBe("premium_above_max");
      const item = priceQuote([
        {
          ...carItem(tables),
          approvals: [{ reason: "premium_above_max", driver: null, maxFigure: null }],
        },
      ]).items[0]!;
      expect(item.outcome).toBe("quoted");
    });

    it("an approved premium maximum covers up to its figure, no more (6.11b)", () => {
      const tables = flatCar({ parameters: { base_rate_pence: 700_000 }, tiers });
      const at = (maxFigure: number) =>
        priceQuote([
          {
            ...carItem(tables),
            approvals: [{ reason: "premium_above_max", driver: null, maxFigure }],
          },
        ]).items[0]!;
      expect(at(700_000).outcome).toBe("quoted");
      expect(at(699_999).reasonCode).toBe("premium_above_max");
    });

    it("approvals with a loading price with the factor (6.11b)", () => {
      const a45 = carItem(
        carV1,
        carInputs({ vehicle: { ...carInputs().vehicle, insuranceGroup: 47 } }),
      );
      const item = priceQuote([
        {
          ...a45,
          loadingPercent: 20,
          approvals: [{ reason: "high_insurance_group", driver: null, maxFigure: 47 }],
        },
      ]).items[0]!;
      expect(item.outcome).toBe("quoted");
      expect(item.factors.at(-1)).toMatchObject({ factor: "underwriter_loading", multiplier: 1.2 });
    });

    it("underwriterApproved never lifts the cover-area decline", () => {
      const quote = priceQuote([
        { ...carItem(carV1, carInputs({ postcodeArea: "JE" })), underwriterApproved: true },
      ]);
      expect(quote.items[0]).toMatchObject({
        outcome: "declined",
        reasonCode: "outside_cover_area",
      });
    });
  });

  it("declines a Crown dependency without rating it", () => {
    const quote = priceQuote([carItem(carV1, carInputs({ postcodeArea: "JE" }))]);
    expect(quote.items[0]).toMatchObject({
      outcome: "declined",
      reasonCode: "outside_cover_area",
      options: [],
      selected: null,
    });
    expect(quote.totalPence).toBe(0);
  });

  it("carries the driver a rule named", () => {
    const tesla = carInputs({
      vehicle: { ...carInputs().vehicle, insuranceGroup: 32 },
      namedDrivers: [{ age: 19, licenceYears: 1 }],
    });
    expect(priceQuote([carItem(carV1, tesla)]).items[0]).toMatchObject({
      outcome: "declined",
      driver: 1,
    });
  });

  it("adds selected add-ons before IPT", () => {
    // business v1 legal_expenses = 4500 a year with no factors
    const quote = priceQuote([
      {
        product: "business",
        inputs: businessInputs(),
        tables: flatBusiness(),
        coverLevel: "comprehensive",
        addons: ["legal_expenses"],
      },
    ]);
    // Flat tables: public liability 6000 (band A) × 1 × 1, employers' 2 × 4500 = 9000; base 15000
    // IPT round((15000 + 4500) × 0.12) = 2340; total 15000 + 4500 + 2340 = 21840
    expect(quote.items[0]!.selected).toMatchObject({
      premiumPence: 15_000,
      addonsPence: 4_500,
      iptPence: 2_340,
      totalPence: 21_840,
    });
    expectSums(quote);
  });

  it("sums exactly for each product alone", () => {
    const businessItem: QuoteItemRequest = {
      product: "business",
      inputs: businessInputs(),
      tables: businessV1,
      coverLevel: "comprehensive",
      addons: [],
    };
    for (const item of [carItem(), homeItem(), businessItem]) expectSums(priceQuote([item]));
  });

  it("refuses an input that isn't a finite, non-negative number", () => {
    // These never pass through a band, so NaN would otherwise price as NaN and skip every rule
    const car = carInputs();
    expect(() =>
      priceQuote([carItem(carV1, { ...car, vehicle: { ...car.vehicle, valuePence: NaN } })]),
    ).toThrow("car: vehicle.valuePence must be a finite number of 0 or more");
    expect(() => priceQuote([homeItem(homeV1, homeInputs({ rebuildCostPence: -1 }))])).toThrow(
      "home: rebuildCostPence must be a finite number of 0 or more",
    );
    expect(() =>
      priceQuote([
        {
          product: "business",
          inputs: businessInputs({ employees: Number.POSITIVE_INFINITY }),
          tables: businessV1,
          coverLevel: "comprehensive",
          addons: [],
        },
      ]),
    ).toThrow("business: employees must be a finite number of 0 or more");
  });

  it("refuses a bundle whose versions disagree on the discount", () => {
    const home = flatHome({ parameters: { bundle_discount_rate: 0.05 } });
    expect(() => priceQuote([carItem(), homeItem(home)])).toThrow(
      "bundle_discount_rate differs between car and home",
    );
  });

  it("refuses two items of one product", () => {
    expect(() => priceQuote([carItem(), carItem()])).toThrow("two car items");
  });

  it("takes the multi-policy rate off one item and leaves a two-item quote alone (6.1b)", () => {
    const one = priceQuote([carItem(carAt(60_000))]);
    const saved = withSingleItemSaving(one, 0.08, 0.12);
    expect(saved.bundleDiscountPence).toBe(4_800);
    expect(saved.items[0]!.selected!.discountPence).toBe(4_800);
    expect(saved.items[0]!.selected!.iptPence).toBe(Math.round((60_000 - 4_800) * 0.12));
    expect(saved.totalPence).toBe(
      saved.subtotalPence - saved.bundleDiscountPence + saved.feesPence + saved.iptPence,
    );
    // Add-ons stay outside the discount: the subtotal is still the premium plus them
    expect(saved.subtotalPence).toBe(one.subtotalPence);

    const both = priceQuote([carItem(carAt(60_000)), homeItem(homeAt(10, 12_000))]);
    expect(withSingleItemSaving(both, 0.5, 0.12)).toBe(both);
  });

  it("records the version it priced with", () => {
    const tables = { ...carV1, id: "v-1" };
    expect(priceQuote([carItem(tables)]).items[0]!.ratingVersionId).toBe("v-1");
    expect(priceQuote([carItem()]).items[0]!.ratingVersionId).toBeNull();
  });
});
