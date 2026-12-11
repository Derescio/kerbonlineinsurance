import { expect, test } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";

// Public reviews (6.9), signed out, writing nothing: it reads the published reviews already on the
// database (`dev` is seeded with them; a fresh database shows "No reviews yet", and the checks that
// need a review are skipped). /reviews with a summary and reviews; the Home tab and the 1-star
// option change the list through the URL; a review's photo opens if one is on the page; the landing
// page's trust stat links to /reviews. axe on /reviews, the photo dialog and / at 390, 768, 1440.

const widths = [390, 768, 1440];

test("anyone reads published reviews, filters them and opens a photo", async ({ page }) => {
  await page.goto("/reviews");
  await expect(page.getByRole("heading", { name: "Customer reviews", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Customer reviews · Kerb");
  const none = page.getByText("No reviews yet.", { exact: false });
  test.skip(await none.isVisible(), "No published reviews on this database");

  await expect(page.getByText(/^from \d+ reviews?$/)).toBeVisible();
  await expect(page.getByRole("article").first()).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Product, through the UI and into the URL
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(/\/reviews\?product=home$/);
  await expect(page.getByRole("heading", { name: "Home reviews", exact: true })).toBeVisible();
  await expect(page.getByText("Ratings spread · home reviews")).toBeVisible();

  // Stars, keeping the product
  await page.getByRole("combobox", { name: "Stars" }).selectOption("1 star");
  await expect(page).toHaveURL(/\/reviews\?product=home&stars=1$/);
  await expect(
    page.getByRole("article").first().or(page.getByText("No reviews match these filters.")),
  ).toBeVisible();

  // A hand-edited URL drops what it can't use
  await page.goto("/reviews?stars=9&product=business&tag=nope");
  await expect(page.getByRole("heading", { name: "All reviews", exact: true })).toBeVisible();

  // A photo, if any review on the first page has one
  await page.goto("/reviews");
  await page.waitForLoadState("networkidle");
  const thumb = page.getByRole("button", { name: /^Open photo 1 of \d+ from / });
  if ((await thumb.count()) > 0) {
    const src = await thumb.first().locator("img").getAttribute("src");
    expect((await page.request.get(src!)).status()).toBe(200);
    await thumb.first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/^Photo 1 of \d+$/)).toBeVisible();
    // Loaded, not broken: `complete` is true for a failed image too
    await expect
      .poll(() => dialog.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await expectNoSeriousAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
});

test("the landing page's trust stat links to /reviews", async ({ page }) => {
  await page.goto("/");
  const stat = page.getByRole("link", {
    name: /^\d\.\d out of 5\. \d+ reviews? from verified Kerb demo customers$/,
  });
  test.skip((await stat.count()) === 0, "No published reviews on this database");
  await expect(page.getByRole("heading", { name: "What customers say" })).toBeVisible();
  await stat.click();
  await expect(page).toHaveURL(/\/reviews$/);
  await expect(page.getByRole("heading", { name: "Customer reviews", level: 1 })).toBeVisible();
});

for (const width of widths) {
  for (const path of ["/reviews", "/"]) {
    test(`${path} at ${width}px has no serious or critical axe violations`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expectNoSeriousAxeViolations(page);
    });
  }
}
