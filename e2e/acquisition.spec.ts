import { expect, test } from "@playwright/test";

import { databaseUrl, quoteAcquisitions, quoteStartedProperties } from "./db";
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

test("landing straight on the car journey from an ad, quote.started carries the ad", async ({
  page,
}) => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't read the event");
  await page.goto(`/quote/car?postcode=E8+3RL&${AD}`);
  await expect(page.getByText("Postcode: E8 3RL")).toBeVisible();
  // The page is server-rendered, so the journey (and its id) appears once the shell hydrates
  const readJourneyId = () =>
    page.evaluate(
      () =>
        (JSON.parse(sessionStorage.getItem("kerb.quote.v1.car") ?? "{}") as { journeyId?: string })
          .journeyId ?? null,
    );
  await expect.poll(readJourneyId, { timeout: 15_000 }).not.toBeNull();
  const journeyId = await readJourneyId();
  await expect
    .poll(() => quoteStartedProperties(journeyId!), { timeout: 15_000 })
    .toEqual({
      product: "car",
      district: "E8",
      channel: "paid_search",
      platform: "google",
      campaign: "car-generic-search",
    });
});

test("an ad link with no postcode goes back to the start and still counts as the ad", async ({
  page,
}) => {
  await page.goto(`/quote/car?${AD}`);
  // The server's redirect carries the tags, so the browser sorts the visit as paid search
  await expect(page).toHaveURL(/\/quote\?type=car&utm_source=google&utm_medium=cpc/);
  await expect(page).toHaveURL(/gclid=e2e-click-id/);
});
