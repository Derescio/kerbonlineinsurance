import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import { databaseUrl } from "./db";

// Kerbie for a guest (7.2): open it on the landing page, ask a suggested question, and watch the
// reply stream in. The server runs with KERBIE_MOCK_MODEL=1 (never Claude) and Cloudflare's
// always-pass Turnstile test keys, so the invisible bot check passes on its own.

/**
 * The cookie bar (3.6) covers the launcher until it's answered, so answer it first, as a visitor
 * would. A click before hydration has no handler yet, so click until the panel opens.
 */
async function openKerbie(page: Page) {
  const panel = page.getByRole("dialog", { name: "Kerbie" });
  await expect(async () => {
    await page
      .getByRole("region", { name: "Cookie choices" })
      .getByRole("button", { name: "Reject cookies" })
      .click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(async () => {
    await page.getByRole("button", { name: /ask kerbie/i }).click({ timeout: 2_000 });
    await expect(panel).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return panel;
}

test("a guest asks Kerbie a question and the reply streams in", async ({ page }) => {
  await page.goto("/");
  const panel = await openKerbie(page);
  await expect(panel.getByText("AI assistant", { exact: true })).toBeVisible();

  await panel.getByRole("button", { name: "What’s an excess?" }).click();

  // The mock's reply: a list, bold words and a link to the car quote
  await expect(panel.getByText("Compulsory excess")).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator("li")).toHaveCount(2);
  await expect(panel.getByRole("link", { name: "get a quote" })).toHaveAttribute(
    "href",
    "/quote/car",
  );
  await expect(panel.getByRole("button", { name: "Send" })).toBeVisible();
});

test("on a phone, Kerbie opens before the cookie bar is answered", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Cookie choices" })).toBeVisible();
  const panel = page.getByRole("dialog", { name: "Kerbie" });
  // A click before hydration has no handler yet; the bar must never be what takes the tap
  await expect(async () => {
    await page.getByRole("button", { name: /ask kerbie/i }).click({ timeout: 2_000 });
    await expect(panel).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
});

for (const width of [1440, 390]) {
  test(`the open panel has no serious axe violations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 });
    await page.goto("/");
    await openKerbie(page);
    await expectNoSeriousAxeViolations(page);
  });
}

// A customer's own documents through Kerbie (7.4): the mock model calls getMyDocuments for a
// documents question, the real tool reads the new policy, and the panel draws the rows and the chip.
const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";

test("a customer finds their certificate through Kerbie", async ({ page }) => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
  test.setTimeout(240_000);
  const email = `delivered+e2e-kerbie-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });

  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  const panel = page.getByRole("dialog", { name: "Kerbie" });
  await expect(async () => {
    await page.getByRole("button", { name: /ask kerbie/i }).click({ timeout: 2_000 });
    await expect(panel).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(
    panel.getByText(/questions about your policies, documents and claims/),
  ).toBeVisible();

  await panel.getByRole("button", { name: "Where’s my certificate of insurance?" }).click();
  const row = panel.getByRole("link", { name: /Certificate of motor insurance/ });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toHaveAttribute("href", `/api/policies/${reference}/documents/certificate`);
  await expect(panel.getByRole("link", { name: /From your documents/ })).toHaveAttribute(
    "href",
    "/account/documents",
  );
  const pdf = await page.request.get(`/api/policies/${reference}/documents/certificate`);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  await expectNoSeriousAxeViolations(page);
});

// The payoff shot (7.5): "add a driver", the confirm card, Confirm, and the driver on the policy
// page. The mock model proposes its fixed driver (Alex Carter); the server checks and prices it.
test("a customer adds a driver through Kerbie's confirm card", async ({ page }) => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
  test.setTimeout(240_000);
  const email = `delivered+e2e-kerbie-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "monthly" });

  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  const panel = page.getByRole("dialog", { name: "Kerbie" });
  await expect(async () => {
    await page.getByRole("button", { name: /ask kerbie/i }).click({ timeout: 2_000 });
    await expect(panel).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(panel.getByText(/I’ll always ask before changing anything/)).toBeVisible();

  await panel.getByRole("button", { name: "Add a driver to my car policy" }).click();
  const card = panel.getByRole("region", { name: "Add a named driver" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText("Here's the change. Nothing's changed yet.")).toBeVisible();
  await expect(card.getByText("Alex Carter")).toBeVisible();
  await expect(card.getByText(`Car policy ${reference}`, { exact: false })).toBeVisible();
  await expectNoSeriousAxeViolations(page);

  await card.getByRole("button", { name: "Confirm change" }).click();
  await expect(card.getByText("Alex Carter added to your car policy")).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByRole("button", { name: "Confirm change" })).toHaveCount(0);

  await card.getByRole("link", { name: /See your drivers/ }).click();
  await expect(page).toHaveURL(new RegExp(`/account/policies/${reference}$`));
  await expect(page.getByText("Alex Carter").first()).toBeVisible();
});
