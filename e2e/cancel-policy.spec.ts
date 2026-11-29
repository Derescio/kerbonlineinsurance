import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import { backdatePolicy, databaseUrl } from "./db";

// Cancelling a policy (6.3d): an annual customer in cooling-off cancels and is refunded at once;
// a monthly customer past cooling-off schedules a cancellation for a month end, then keeps the
// policy. Like policy-changes.spec it needs E2E_DATABASE_URL and a Stripe test publishable key, and
// skips without them. axe on the dialog at 390, 768 and 1440 px.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
// A toast after a Stripe call on a cold dev server can take a while
const TOAST_MS = 30_000;

async function axeAtEachWidth(page: Page) {
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
}

async function openCancel(page: Page, reference: string) {
  await page.goto(`/account/policies/${reference}`);
  await expect(page.getByRole("heading", { name: "Make a change" })).toBeVisible();
  // A click before the page is ready is lost
  await page.waitForLoadState("networkidle");
  await page
    .getByRole("region", { name: "Make a change" })
    .getByRole("button", { name: /Cancel policy/ })
    .click();
  return page.getByRole("dialog", { name: "Cancel policy" });
}

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("an annual customer in cooling-off cancels and is refunded", async ({ page }) => {
  test.setTimeout(240_000);
  const email = `delivered+e2e-cancel-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });
  const dialog = await openCancel(page, reference);

  await expect(dialog.getByText("Driving without insurance is illegal")).toBeVisible();
  await dialog.getByLabel("Why are you cancelling?").selectOption("cheaper_elsewhere");
  await expect(dialog.getByText(/14-day cooling-off period/)).toBeVisible();
  await axeAtEachWidth(page);
  await dialog.getByRole("button", { name: "Cancel policy" }).click();
  await expect(
    page.getByText(/^Your policy is cancelled\. We've refunded £[\d,]+\.\d\d\.$/),
  ).toBeVisible({
    timeout: TOAST_MS,
  });
  await expect(page.getByRole("group", { name: "Cancelled" })).toBeVisible();
});

test("a monthly customer schedules a cancellation, then keeps the policy", async ({ page }) => {
  test.setTimeout(240_000);
  const email = `delivered+e2e-cancel-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "monthly" });
  await backdatePolicy(email, reference);
  const dialog = await openCancel(page, reference);

  // The first month end is the default
  const endsOn = dialog.getByLabel("End my cover on");
  await expect(endsOn).toBeVisible();
  const day = await endsOn.locator("option:checked").innerText();
  await dialog.getByLabel("Why are you cancelling?").selectOption("sold_or_moved");
  await expect(dialog.getByText(/^You pay monthly, so your last payment on/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel policy" }).click();
  await expect(page.getByText(`Your policy will end on ${day}.`)).toBeVisible({
    timeout: TOAST_MS,
  });

  const ends = page.getByRole("group", { name: "Ends" });
  await expect(ends).toContainText(day);
  await expect(page.getByRole("button", { name: /Change cover/ })).toHaveCount(0);
  await ends.getByRole("button", { name: "Keep my policy" }).click();
  await expect(page.getByText("Your policy will carry on.")).toBeVisible({ timeout: TOAST_MS });
  await expect(
    page
      .getByRole("region", { name: "Make a change" })
      .getByRole("button", { name: /Change cover/ }),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "Renews" })).toBeVisible();
});
