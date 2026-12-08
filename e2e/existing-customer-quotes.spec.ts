import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import { databaseUrl } from "./db";
import { completeCarJourney } from "./quote-journey";
import { payWithTestCard } from "./stripe";

// An existing customer quoting again (6.1c): a customer buys the Golf (no plate) → the Overview's
// "Get a quote" starts a fresh, prefilled quote → the same Golf at the gate asks "Is this a
// different car?" → a registration saves it → My quotes shows it ready, with its plate and its
// saved and valid days → bought → a third quote for that plate is refused as cover already held.
// Like buy.spec.ts it needs E2E_DATABASE_URL and a Stripe test publishable key, and skips without
// either.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
const WIDTHS = [390, 768, 1440];

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { level: 1, name });

/** Axe at phone, tablet and desktop widths, ending at desktop */
async function axeAtEveryWidth(page: Page) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
}

/**
 * From the account's "Get a quote" to the gate: the car journey is fresh and seeded from the
 * account, About you shows it, and the rest of the answers come from the fixture, keeping the
 * fresh journey's id and seed
 */
async function quoteTheGolfAgain(page: Page, start: "overview" | "my-quotes") {
  if (start === "overview") {
    await page.goto("/account");
    await page.waitForLoadState("networkidle");
    await page
      .getByRole("region", { name: "Your policies" })
      .getByRole("button", { name: "Get a quote" })
      .click();
  } else {
    await page.goto("/quote/retrieve");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Get a new quote" }).click();
  }
  await expect(page).toHaveURL(/\/quote\?postcode=E8(\+|%20)3RL$/);
  await expect(page.getByLabel("Your postcode")).toHaveValue("E8 3RL");
  await page.waitForLoadState("networkidle");
  await page.getByText("Car", { exact: true }).click();
  await page.getByRole("button", { name: "Continue with car" }).click();
  await expect(page).toHaveURL(/\/quote\/car/);

  // The fresh journey carries the account's details; About you opens prefilled once a car is set
  const answers = await completeCarJourney(page);
  await page.evaluate(
    ({ answers }) => {
      const fresh = JSON.parse(sessionStorage.getItem("kerb.quote.v1.car")!) as {
        fromCustomer?: unknown;
      };
      if (!fresh.fromCustomer) throw new Error("The fresh journey has no fromCustomer");
      const { mainDriver: _m, usage: _u, claims: _c, namedDrivers: _n, ...car } = answers;
      sessionStorage.setItem(
        "kerb.quote.v1.car",
        JSON.stringify({ ...fresh, vehicle: car.vehicle }),
      );
    },
    { answers },
  );
  await page.goto("/quote/car?postcode=E8+3RL&step=about");
  await expect(heading(page, "Tell us about you")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("First name")).toHaveValue("Alex");
  await expect(page.getByLabel("Last name")).toHaveValue("Morgan");
  await expect(page.getByLabel("Address line 1")).toHaveValue("18 Albion Road");

  await page.evaluate(
    ({ answers }) => {
      const fresh = JSON.parse(sessionStorage.getItem("kerb.quote.v1.car")!) as Record<
        string,
        unknown
      >;
      const { journeyId: _id, startedAt: _at, ...rest } = answers;
      sessionStorage.setItem("kerb.quote.v1.car", JSON.stringify({ ...fresh, ...rest }));
    },
    { answers },
  );
  await page.goto("/quote/car?postcode=E8+3RL&step=quote");
  await expect(page.getByRole("heading", { name: "Your Comprehensive price" })).toBeVisible();
  await page.getByRole("button", { name: "Choose cover" }).click();
  await page.getByRole("button", { name: "Continue with Comprehensive" }).click();
  await page.getByRole("button", { name: "Continue with car only" }).click();
  await expect(page).toHaveURL(/step=buy/);
}

test("an existing customer quotes the same car again, gives its registration, and can't buy a plate they hold", async ({
  page,
}) => {
  test.skip(
    !databaseUrl,
    "E2E_DATABASE_URL isn't set, so the run can't confirm the new account's email",
  );
  test.skip(
    !STRIPE_KEY.startsWith("pk_test_"),
    "VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY isn't a test publishable key (pk_test_…), so Stripe's form can't be filled",
  );
  test.setTimeout(420_000);
  const email = `delivered+e2e-existing-${Date.now()}@resend.dev`;

  // 1. A customer with the Golf, bought with no plate
  const first = await buyCarPolicy(page, { email, plan: "annual" });
  await page.getByRole("link", { name: "Go to my account" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await page
    .getByRole("region", { name: "Cookie choices" })
    .getByRole("button", { name: "Reject cookies" })
    .click();

  // 2. "Get a quote" on the Overview: fresh, prefilled, the same Golf → is this a different car?
  await quoteTheGolfAgain(page, "overview");
  const ask = page.getByText(
    `You already insure a 2021 Volkswagen Golf 1.0 TSI Life 5dr (${first}). Is this a different car? Enter its registration to carry on.`,
  );
  await expect(ask).toBeVisible({ timeout: 30_000 });
  await axeAtEveryWidth(page);
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect(page.getByText("Enter your registration.")).toBeVisible();
  await page.getByRole("textbox", { name: "Registration" }).fill("kr23 pzx");
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect(heading(page, "Confirm and pay")).toBeVisible({ timeout: 30_000 });

  // 3. My quotes: the new quote ready, its plate and its days; the bought one under Bought
  await page.goto("/quote/retrieve");
  await expect(heading(page, "My quotes")).toBeVisible();
  const ready = page
    .getByRole("article", { name: /^Quote KRB-Q-\d{5}$/ })
    .filter({ hasText: "Ready to buy" });
  await expect(ready).toHaveCount(1);
  await expect(ready.getByText("KR23PZX · Comprehensive")).toBeVisible();
  await expect(
    ready.getByText(/^Saved \d{1,2} [A-Z][a-z]{2,3} · valid until \d{1,2} [A-Z][a-z]{2,3}$/),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Bought" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await axeAtEveryWidth(page);

  // 4. Buy it: the second Golf, told apart by its plate
  await ready.getByRole("link", { name: "Continue quote" }).click();
  await expect(heading(page, "Confirm and pay")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByText("I confirm my details are correct").click();
  await page.getByText("I agree to the policy terms and understand my cover").click();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await payWithTestCard(page, { name: "Alex Morgan", email });
  await expect(page).toHaveURL(/\/quote\/covered\//, { timeout: 60_000 });
  const second = (await page
    .getByRole("region", { name: /^Policy KRB-\d{6}$/ })
    .getAttribute("aria-label"))!.replace("Policy ", "");

  // 5. "Get a new quote" from My quotes: the same Golf asks again, and that plate is held
  await quoteTheGolfAgain(page, "my-quotes");
  await expect(page.getByText(/Is this a different car\?/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("textbox", { name: "Registration" }).fill("KR23 PZX");
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect(page.getByText(`You already have cover for this car (${second}).`)).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("link", { name: "Go to my account" })).toBeVisible();
  await axeAtEveryWidth(page);
});
