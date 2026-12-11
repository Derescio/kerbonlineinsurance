import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { readJourney } from "#/features/quote/journey-store";
import type { AccountCustomer } from "#/server/data/multi-policy";
import type { NextPayment } from "#/server/data/policies";
import { renderWithRouter } from "#/test/router";

import { Overview } from "./Overview";
import { policy } from "./overview.fixtures";

// The Overview (6.1; Figma 01 258:3608, 02 258:3635, 03 258:3659), from its data. The shell is
// tested in account-shell.browser.test.tsx.

const now = new Date("2026-11-18T09:00:00Z");
const due: NextPayment = { kind: "due", amountPence: 4_470, dueOn: "2026-12-01" };

function show(props: Partial<Parameters<typeof Overview>[0]> = {}) {
  return renderWithRouter(
    <Overview
      name="Maya Patel"
      policies={[]}
      nextPayment={{ kind: "none" }}
      now={now}
      {...props}
    />,
    "/account",
  );
}

const stat = (label: string) => page.getByRole("group", { name: label });
/** Text somewhere in an element, not its whole text */

describe("Overview: Open claims (6.6; Figma 304:9186, 304:9300)", () => {
  const car = policy({ id: "car" });

  it("shows the count, the newest claim with its badge, new messages and View claims", async () => {
    await show({
      policies: [car],
      openClaims: {
        count: 1,
        newest: { reference: "KRB-C-20931", status: "assessing" },
        newMessages: 1,
      },
    });
    const card = stat("Open claims");
    await expect.element(card.getByText("1", { exact: true })).toBeVisible();
    await expect.element(card.getByText("KRB-C-20931")).toBeVisible();
    await expect.element(card.getByText("Being assessed")).toBeVisible();
    await expect.element(card.getByText("1 new message")).toBeVisible();
    await expect
      .element(card.getByRole("link", { name: "View claims" }))
      .toHaveAttribute("href", "/account/claims");
  });

  it("says Nothing open with none", async () => {
    await show({ policies: [car] });
    const card = stat("Open claims");
    await expect.element(card.getByText("0", { exact: true })).toBeVisible();
    await expect.element(card.getByText("Nothing open")).toBeVisible();
  });

  it("has no stat row, so no card, with no policies", async () => {
    await show();
    await expect.element(stat("Open claims")).not.toBeInTheDocument();
  });
});

describe("Overview: a bundle whose home was cancelled (6.3d)", () => {
  it("names the car's own share of the saving, not the bundle's", async () => {
    const car = policy({
      id: "car",
      bundle: { id: "b1", savingPence: 8_334, ownSavingPence: 5_000 },
      annualPremiumPence: 69_459,
    });
    const home = policy({
      id: "home",
      product: "home",
      status: "cancelled",
      bundle: { id: "b1", savingPence: 8_334, ownSavingPence: 3_334 },
      label: { kind: "home", line1: "9 Rosebery Gardens", town: "Hackney" },
    });
    await show({ policies: [car, home], nextPayment: due });
    const policies = page.getByRole("region", { name: "Your policies" });
    await expect.element(policies.getByText("You save £50.00 a year on your car")).toBeVisible();
    await expect.element(policies.getByText("You save £83.34 a year")).not.toBeInTheDocument();
  });
});

describe("Overview, frame 01: a car + home bundle", () => {
  const bundle = { id: "b1", savingPence: 9_600, ownSavingPence: 4_800 };
  const car = policy({ id: "car", bundle, annualPremiumPence: 53_640 });
  const home = policy({
    id: "home",
    product: "home",
    coverLevel: "plus",
    bundle,
    annualPremiumPence: 54_780,
    label: { kind: "home", line1: "11 Rosebery Gardens", town: "London" },
  });

  it("greets with the date and says you’re covered", async () => {
    await show({ policies: [car, home], nextPayment: due });
    await expect.element(page.getByText("Wednesday 18 November")).toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("Hi Maya, you’re covered.");
  });

  it("has the four stat cards, Open claims last (6.6)", async () => {
    await show({ policies: [car, home], nextPayment: due });
    await expect.element(stat("Policies").getByText("2")).toBeVisible();
    await expect.element(stat("Next payment").getByText("£44.70")).toBeVisible();
    await expect.element(stat("Next payment").getByText("on 1 Dec")).toBeVisible();
    await expect
      .element(stat("Next payment").getByRole("link", { name: "Manage payments" }))
      .toHaveAttribute("href", "/account/billing");
    await expect.element(stat("A year").getByText("£1,084.20")).toBeVisible();
    await expect.element(stat("A year").getByText("after your £96.00 bundle saving")).toBeVisible();
    await expect.element(stat("Open claims").getByText("Nothing open")).toBeVisible();
  });

  it("celebrates car + home with the saving, then the car by plate and the home by address", async () => {
    await show({ policies: [car, home], nextPayment: due });
    const policies = page.getByRole("region", { name: "Your policies" });
    const banner = policies.getByRole("group", { name: "Car + home. Better together." });
    await expect.element(banner.getByText("Bundle activated")).toBeVisible();
    await expect
      .element(banner.getByText("Covered together, so you pay less for both."))
      .toBeVisible();
    await expect.element(banner.getByText("£96", { exact: true })).toBeVisible();
    await expect.element(banner.getByText("saved every year")).toBeVisible();
    await expect.element(banner.getByText("Already included in your price")).toBeVisible();
    await expect.element(policies.getByText("Car + home bundle")).not.toBeInTheDocument();
    await expect.element(policies.getByText("KR24 BXL")).toBeVisible();
    await expect.element(policies.getByText("Volkswagen Golf")).toBeVisible();
    await expect.element(policies.getByText("Comprehensive")).toBeVisible();
    await expect.element(policies.getByText("11 Rosebery Gardens, London")).toBeVisible();
    await expect.element(policies.getByText("Active").first()).toBeVisible();
    await expect.element(policies.getByText("Renews 14 Mar 2027").first()).toBeVisible();
    await expect
      .element(policies.getByRole("link", { name: "My quotes" }))
      .toHaveAttribute("href", "/quote/retrieve");
  });

  it("has no add-product card (6.1b)", async () => {
    await show({ policies: [car, home], nextPayment: due });
    await expect.element(page.getByText(/Add (car|home) insurance/)).not.toBeInTheDocument();
  });
});

describe("Overview, frame 02: one lapsed policy", () => {
  const lapsed = policy({ status: "lapsed" });

  it("drops ‘you’re covered’, says Payment due, and explains the lapse", async () => {
    await show({ policies: [lapsed], nextPayment: { kind: "overdue", outstandingPence: 4_470 } });
    const greeting = page.getByRole("heading", { level: 1 });
    await expect.element(greeting).toHaveTextContent("Hi Maya");
    await expect.element(greeting).not.toHaveTextContent("covered");
    await expect.element(stat("Policies").getByText("1")).toBeVisible();
    await expect.element(stat("Next payment").getByText("Payment due")).toBeVisible();
    await expect.element(stat("Next payment").getByText("£44.70 outstanding")).toBeVisible();
    await expect.element(stat("A year").getByText("£536.40")).toBeVisible();
    await expect.element(page.getByText("Lapsed")).toBeVisible();
    await expect
      .element(
        page.getByText("Your payment didn’t go through. Update your card to restart your cover."),
      )
      .toBeVisible();
    await expect.element(page.getByText(/^Renews/)).not.toBeInTheDocument();
  });
});

describe("Overview, frame 03: no policies yet", () => {
  it("has no stat cards, and offers a quote", async () => {
    await show();
    const greeting = page.getByRole("heading", { level: 1 });
    await expect.element(greeting).toHaveTextContent("Hi Maya");
    await expect.element(greeting).not.toHaveTextContent("covered");
    await expect.element(stat("Policies")).not.toBeInTheDocument();
    await expect.element(page.getByText("You don’t have any policies yet.")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Get a quote" }))
      .toHaveAttribute("href", "/quote");
    await expect
      .element(page.getByRole("link", { name: "My quotes" }))
      .toHaveAttribute("href", "/quote/retrieve");
  });
});

describe("Overview, other cases", () => {
  it("says all paid, with no Manage payments, for someone who paid for the year", async () => {
    await show({ policies: [policy({ monthly: false })] });
    await expect.element(stat("Next payment").getByText("All paid for this year")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Manage payments" }))
      .not.toBeInTheDocument();
  });

  it("shows a car with no plate by make and model only", async () => {
    await show({
      policies: [policy({ label: { kind: "car", plate: null, make: "Tesla", model: "Model 3" } })],
      nextPayment: due,
    });
    await expect.element(page.getByText("Tesla Model 3")).toBeVisible();
    expect(document.querySelector(".kb-plate")).toBeNull();
  });

  it("greets without a name when there isn't one", async () => {
    await show({ name: "   ", policies: [policy()] });
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("Hi, you’re covered.");
  });

  it("greets a one-word name, and doesn't count a cancelled policy", async () => {
    await show({ name: "Cher", policies: [policy(), policy({ id: "p2", status: "cancelled" })] });
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("Hi Cher, you’re covered.");
    await expect.element(stat("Policies").getByText("1")).toBeVisible();
    await expect.element(page.getByText("Cancelled")).toBeVisible();
  });
});

const maya: AccountCustomer = {
  firstName: "Maya",
  lastName: "Patel",
  dateOfBirth: "1990-04-12",
  addressLine1: "11 Rosebery Gardens",
  addressLine2: null,
  town: "London",
  postcode: "N8 9AB",
};

describe("Overview: Get a quote (6.1c, decisions 11 and 12)", () => {
  it("the overview has Get a quote beside My quotes, whatever is held", async () => {
    for (const policies of [[policy(), policy({ id: "home", product: "home" })], []]) {
      sessionStorage.clear();
      const { router, screen } = await show({ policies, customer: maya });
      const head = page.getByRole("region", { name: "Your policies" });
      await expect.element(head.getByRole("link", { name: "My quotes" })).toBeVisible();
      await head.getByRole("button", { name: "Get a quote" }).click();
      await expect.poll(() => router.state.location.pathname).toBe("/quote");
      expect(readJourney("car")?.fromCustomer).toMatchObject({ firstName: "Maya" });
      expect(readJourney("home")?.fromCustomer).toMatchObject({ firstName: "Maya" });
      await screen.unmount();
    }
  });
});

describe("Overview, add another product (6.1b)", () => {
  it("offers home with the saving, and starts a fresh journey from the customer", async () => {
    sessionStorage.clear();
    await show({
      policies: [policy()],
      offers: [{ product: "home", savingRate: 0.08 }],
      customer: maya,
    });
    await expect
      .element(page.getByText("You save 8% because you already insure your car with us."))
      .toBeVisible();
    await page.getByRole("button", { name: "Add home insurance" }).click();
    const journey = readJourney("home");
    expect(journey?.postcode).toBe("N8 9AB");
    expect(journey?.fromCustomer).toMatchObject({
      firstName: "Maya",
      lastName: "Patel",
      dateOfBirth: "1990-04-12",
      addressLine1: "11 Rosebery Gardens",
      town: "London",
    });
    expect(journey?.fromCustomer && "status" in journey.fromCustomer).toBe(false);
    expect(journey?.mainDriver).toBeUndefined();
  });

  it("offers car without a saving sentence when the home policy has lapsed", async () => {
    await show({
      offers: [{ product: "car", savingRate: null }],
      customer: maya,
    });
    await expect.element(page.getByRole("button", { name: "Add car insurance" })).toBeVisible();
    await expect.element(page.getByText(/You save/)).not.toBeInTheDocument();
  });

  it("celebrates car + home bought apart, with the saving the earlier car earned", async () => {
    const car = policy({ id: "car" });
    const home = policy({
      id: "home",
      product: "home",
      earnedBy: { policyId: "car", savingPence: 3_814 },
      label: { kind: "home", line1: "1471 Harmony Road N", town: "Brooklyn" },
    });
    await show({ policies: [car, home], customer: maya });
    const banner = page.getByRole("group", { name: "Car + home. Better together." });
    await expect.element(banner.getByText("£38.14", { exact: true })).toBeVisible();
    await expect
      .element(
        banner.getByText(
          "Your home insurance costs less because you already insure your car with us.",
        ),
      )
      .toBeVisible();
    await expect.element(stat("A year").getByText("after your £38.14 saving")).toBeVisible();
    await expect.element(page.getByText(/You save/)).not.toBeInTheDocument();
  });

  it("says the car is cheaper when the earlier home earned the saving", async () => {
    await show({
      policies: [
        policy({ id: "car", earnedBy: { policyId: "home", savingPence: 4_291 } }),
        policy({ id: "home", product: "home" }),
      ],
    });
    const banner = page.getByRole("group", { name: "Car + home. Better together." });
    await expect
      .element(
        banner.getByText(
          "Your car insurance costs less because you already insure your home with us.",
        ),
      )
      .toBeVisible();
    await expect.element(banner.getByText("£42.91", { exact: true })).toBeVisible();
  });

  it("celebrates car + home with no saving without the £ panel", async () => {
    await show({ policies: [policy({ id: "car" }), policy({ id: "home", product: "home" })] });
    const banner = page.getByRole("group", { name: "Car + home. Better together." });
    await expect
      .element(banner.getByText("Your car and home are covered. One less thing to think about."))
      .toBeVisible();
    await expect.element(page.getByText("saved every year")).not.toBeInTheDocument();
  });

  it("doesn't celebrate a car on its own, even with an add-home card", async () => {
    await show({
      policies: [policy()],
      offers: [{ product: "home", savingRate: 0.08 }],
      customer: maya,
    });
    await expect.element(page.getByText("Car + home. Better together.")).not.toBeInTheDocument();
    await expect.element(page.getByText("Bundle activated")).not.toBeInTheDocument();
  });

  it("doesn't celebrate while the home has lapsed", async () => {
    await show({
      policies: [policy({ id: "car" }), policy({ id: "home", product: "home", status: "lapsed" })],
    });
    await expect.element(page.getByText("Car + home. Better together.")).not.toBeInTheDocument();
  });

  it("shows no card when there is nothing to add", async () => {
    await show({ policies: [policy(), policy({ id: "home", product: "home" })], customer: maya });
    await expect
      .element(page.getByRole("button", { name: /Add .* insurance/ }))
      .not.toBeInTheDocument();
  });
});
