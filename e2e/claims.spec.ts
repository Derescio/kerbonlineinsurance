import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy, buyHomePolicy } from "./buy-policy";
import { backdatePolicy, databaseUrl } from "./db";

// Starting a claim (6.4): a car claim from the policy page, saved and resumed; a home claim from
// the Claims tab; deleting a draft. Each policy is moved 20 days into its term, since a claim needs
// cover that has started. Like the other account specs it needs E2E_DATABASE_URL and a Stripe test
// publishable key (to buy the policy), and skips without them. axe on each page at 390, 768 and
// 1440 px.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";

async function axeAtEachWidth(page: Page) {
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("car: start from the policy page, save and exit, resume and fill step 2", async ({ page }) => {
  test.setTimeout(240_000);
  const email = `delivered+e2e-claims-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });
  await backdatePolicy(email, reference);

  await page.goto(`/account/policies/${reference}`);
  await page.getByRole("link", { name: "Start a claim" }).click();
  await expect(page.getByRole("heading", { name: "What do you need to claim for?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await axeAtEachWidth(page);
  await page.getByText("Collision or vehicle damage", { exact: true }).first().click();
  await page.getByRole("button", { name: "Save and exit" }).click();

  await expect(page.getByText("Claim saved as a draft.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "We’ll help you get back on track." }),
  ).toBeVisible();
  await axeAtEachWidth(page);
  await page.getByRole("link", { name: "Continue your claim" }).click();

  await expect(page.getByRole("heading", { name: "What do you need to claim for?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Continue to incident details" }).click();

  await expect(page.getByRole("heading", { name: "Tell us what happened" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Date of incident").fill(today());
  await page.getByLabel("Where did it happen?").fill("A4 Bath Road, Reading");
  await page
    .getByLabel("Describe what happened")
    .fill("Another car reversed into mine at the lights.");
  await page.getByRole("button", { name: "Another vehicle involved" }).click();
  await page.getByRole("group", { name: "Person 1" }).getByLabel("Name").fill("Sam Lee");
  await page.getByRole("group", { name: "Person 1" }).getByLabel("Registration").fill("AB12 CDE");
  await axeAtEachWidth(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await expect(
    page.getByText("Claim saved. You’ll add photos and send it in the next step."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue your claim" })).toHaveAttribute(
    "href",
    /\/what-happened$/,
  );
});

test("home: start from the Claims tab", async ({ page }) => {
  test.setTimeout(240_000);
  const email = `delivered+e2e-claims-${Date.now()}@resend.dev`;
  const reference = await buyHomePolicy(page, { email });
  await backdatePolicy(email, reference);

  await page.goto("/account");
  await page
    .getByRole("navigation", { name: "Account" })
    .getByRole("link", { name: "Claims" })
    .click();
  await page.getByRole("link", { name: "Start a new claim" }).click();
  await expect(page.getByRole("heading", { name: "What do you need to claim for?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByText("Escape of water", { exact: true }).first().click();
  await page.getByRole("button", { name: "Continue to incident details" }).click();

  await expect(page.getByRole("heading", { name: "Tell us what happened" })).toBeVisible();
  await expect(page.getByLabel("Where did it happen?")).not.toHaveValue("");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Date of incident").fill(today());
  await page.getByLabel("Describe what happened").fill("A pipe burst under the kitchen sink.");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByText("Claim saved. You’ll add photos and send it in the next step."),
  ).toBeVisible();
});

test("delete a draft", async ({ page }) => {
  test.setTimeout(240_000);
  const email = `delivered+e2e-claims-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });
  await backdatePolicy(email, reference);

  await page.goto(`/account/claims/new?policy=${reference}`);
  await page.waitForLoadState("networkidle");
  await page.getByText("Glass damage", { exact: true }).first().click();
  await page.getByRole("button", { name: "Save and exit" }).click();
  await expect(page.getByText("Claim saved as a draft.")).toBeVisible();
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: "Delete draft" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete draft" }).click();
  await expect(page.getByText("Draft deleted.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue your claim" })).toHaveCount(0);
});
