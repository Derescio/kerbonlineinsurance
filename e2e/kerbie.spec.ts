import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";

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
