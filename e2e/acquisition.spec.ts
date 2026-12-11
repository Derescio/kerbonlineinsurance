import { expect, test } from "@playwright/test";

import { databaseUrl, quoteAcquisitions } from "./db";
import { withCompleteJourney } from "./quote-journey";

// Where a quote came from (6.14): a visitor lands straight on the quote page from a Google ad, so
// the visit is sorted before the journey shell records quote.started (React runs its effect before
// any root one), and the quote the sign-up saves keeps paid_search / google / the campaign. Needs
// E2E_DATABASE_URL to read the saved quote, and skips without it.

const PASSWORD = "kerb e2e password 2026";
const AD = "utm_source=google&utm_medium=cpc&utm_campaign=car-generic-search&gclid=e2e-click-id";

test("a quote from a Google ad keeps its channel, platform and campaign", async ({ page }) => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't read the saved quote");
  test.setTimeout(120_000);
  const email = `delivered+e2e-acquisition-${Date.now()}@resend.dev`;

  await withCompleteJourney(page);
  await page.goto(`/quote/car?postcode=E8+3RL&step=quote&${AD}`);
  await expect(page.getByRole("heading", { name: "Your Comprehensive price" })).toBeVisible();
  await page.getByRole("button", { name: "Choose cover" }).click();
  await page
    .getByRole("button", { name: /^Continue with (Essential|Comprehensive|Plus)$/ })
    .click();
  await expect(page).toHaveURL(/step=add-home/);
  await page.getByRole("button", { name: "Continue with car only" }).click();

  await expect(page).toHaveURL(/step=buy/);
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.locator('[name="cf-turnstile-response"]')).not.toHaveValue("", {
    timeout: 15_000,
  });
  await page.getByLabel("Full name").fill("Alex Morgan");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Create a password").fill(PASSWORD);
  await page.getByText("I agree to the terms of use").click();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();

  // The sign-up saves the quote after it answers (5.6, 4.4b)
  await expect
    .poll(() => quoteAcquisitions(email), { timeout: 20_000 })
    .toEqual([{ channel: "paid_search", platform: "google", campaign: "car-generic-search" }]);
});
