import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import { databaseUrl, policyEndsOn } from "./db";

// Renewing a policy (6.3e), using the daily cron route's asOf test day (decision 12): an annual
// customer's renewal is priced 30 days out, reviewed with a new mileage, and taken on the payment
// day from the card saved at purchase. Needs E2E_DATABASE_URL, a Stripe test publishable key,
// CRON_SECRET and migration 0030 with the 2027 rates (pnpm db:reference) on the database; it skips
// without the first three. axe on the dialog at 390, 768 and 1440 px.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
const CRON_SECRET = process.env.CRON_SECRET ?? "";
const TOAST_MS = 30_000;

const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The daily run as of `asOf`, for this one policy only (a test never touches anyone else's) */
async function runDay(request: APIRequestContext, asOf: string, policy: string) {
  const response = await request.get(`/api/cron/daily?asOf=${asOf}&policy=${policy}`, {
    headers: { authorization: `Bearer ${CRON_SECRET}` },
    timeout: 120_000,
  });
  expect(response.status()).toBe(200);
  expect((await response.json()).failed).toBe(0);
}

async function openPolicy(page: Page, reference: string) {
  await page.goto(`/account/policies/${reference}`);
  await expect(page.getByRole("heading", { name: "Make a change" })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
  test.skip(!CRON_SECRET, "CRON_SECRET isn't set, so the run can't call the daily jobs");
});

test("an annual customer reviews next year's price, changes the mileage, and is renewed", async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  const email = `delivered+e2e-renew-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });
  const endsOn = await policyEndsOn(email, reference);

  // 30 days out: next year is priced
  await runDay(request, addDays(endsOn, -29), reference);
  await openPolicy(page, reference);
  await page
    .getByRole("region", { name: "Make a change" })
    .getByRole("button", { name: /Review renewal/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Review renewal" });
  await expect(dialog.getByText("This year")).toBeVisible();
  await expect(dialog.getByText(/^From /)).toBeVisible();
  await expect(dialog.getByText(/^Your price (went up|went down|stays the same)/)).toBeVisible();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
  const before = await dialog.locator(".rn-box__value").nth(1).innerText();
  await dialog.getByLabel("Estimated miles next year").fill("4000");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Your renewal is saved.")).toBeVisible({ timeout: TOAST_MS });

  // The price follows the new mileage
  await page
    .getByRole("region", { name: "Make a change" })
    .getByRole("button", { name: /Review renewal/ })
    .click();
  await expect(dialog.getByLabel("Estimated miles next year")).toHaveValue("4000");
  await expect(dialog.locator(".rn-box__value").nth(1)).not.toHaveText(before);
  await dialog.getByRole("button", { name: "Back" }).click();

  // The payment day: the saved card is charged and next year's policy is written
  await runDay(request, addDays(endsOn, -2), reference);
  await page.reload();
  await expect(page.getByRole("group", { name: "Renewed" })).toContainText(`Starts`);
});
