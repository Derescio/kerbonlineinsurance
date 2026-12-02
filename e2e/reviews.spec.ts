import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import { databaseUrl, publishReview } from "./db";

// Writing a review (6.7): from the Overview's "Leave a review" card, a 4-star review with two tags,
// a title idea typed over (6.7b) and a photo; thanks; the card goes; the policy page shows it
// waiting for checks; an edit keeps it pending. Then, published by the database (6.8's queue comes later), the policy page dates it and
// the edit page warns it goes back for checks. The photo goes to the `kerb-dev` R2 bucket, so the
// run needs the R2_* values in .env.local. Like the other account specs it needs E2E_DATABASE_URL
// and a Stripe test publishable key, and skips without them. axe at 390, 768 and 1440 px.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";

// R2's CORS allows only content-type, so locally the spec sends no extra headers (6.5)
if (!process.env.BASE_URL || /localhost|127\.0\.0\.1/.test(process.env.BASE_URL)) {
  test.use({ extraHTTPHeaders: {} });
}

async function axeAtEachWidth(page: Page) {
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** A real JPEG, from a screenshot of the page itself */
async function photo(page: Page, name: string) {
  return {
    name,
    mimeType: "image/jpeg",
    buffer: await page.screenshot({ type: "jpeg", quality: 60 }),
  };
}

async function passTurnstile(page: Page) {
  await expect(page.locator('[name="cf-turnstile-response"]')).not.toHaveValue("", {
    timeout: 15_000,
  });
}

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("write a review from the Overview, with tags and a photo, then edit it", async ({ page }) => {
  test.setTimeout(300_000);
  const email = `delivered+e2e-reviews-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });

  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  const prompt = page.getByRole("region", { name: "How are we doing?" });
  await expect(prompt).toBeVisible();
  await axeAtEachWidth(page);
  await prompt.getByRole("link", { name: "Leave a review" }).click();

  await expect(page.getByRole("heading", { name: "How’s your car insurance?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await axeAtEachWidth(page);

  // Sent empty: every field says what's missing
  await passTurnstile(page);
  await page.getByRole("button", { name: "Send review" }).click();
  await expect(page.getByText("There are 3 things to check")).toBeVisible();
  await axeAtEachWidth(page);

  await page.getByRole("radio", { name: "4 stars" }).check();
  await page.getByRole("button", { name: "Price", exact: true }).click();
  await page.getByRole("button", { name: "Claims", exact: true }).click();
  // A title idea (6.7b) fills the box; typing over it is still theirs to do
  const ideas = page.getByRole("group", { name: "Title ideas", exact: true });
  await ideas.getByRole("button", { name: "Claim sorted fast", exact: true }).click();
  await expect(page.getByLabel("Give it a title")).toHaveValue("Claim sorted fast");
  await expect(ideas.getByRole("button", { name: "Claim sorted fast" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByLabel("Give it a title").fill("Claim sorted fast, no fuss");
  await expect(ideas).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Your review" })
    .fill("Sent photos from my phone the same evening and had the payout within two weeks.");
  await page
    .getByLabel("Choose photos", { exact: true })
    .setInputFiles([await photo(page, "bumper.jpg")]);
  await expect(page.getByText("1 of 3 photos")).toBeVisible();
  await passTurnstile(page);
  await page.getByRole("button", { name: "Send review" }).click();

  await expect(page.getByRole("heading", { name: "Thanks for your review" })).toBeVisible({
    timeout: 30_000,
  });
  await axeAtEachWidth(page);

  await page.getByRole("link", { name: "Back to overview" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "How are we doing?" })).toHaveCount(0);

  await page.goto(`/account/policies/${reference}`);
  await page.waitForLoadState("networkidle");
  const card = page.getByRole("region", { name: "Your review" });
  await expect(card.getByText("Waiting for checks")).toBeVisible();
  await expect(card.getByText("Claim sorted fast, no fuss")).toBeVisible();
  await card.getByRole("link", { name: "Edit review" }).click();

  await expect(page.getByLabel("Give it a title")).toHaveValue("Claim sorted fast, no fuss");
  // Typing before React hydrates is undone when it does (the stored value wins)
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await page.getByLabel("Give it a title").fill("Claim sorted really fast");
  await passTurnstile(page);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Thanks for your review" })).toBeVisible();

  await page.goto(`/account/policies/${reference}`);
  await expect(card.getByText("Claim sorted really fast")).toBeVisible();
  await expect(card.getByText("Waiting for checks")).toBeVisible();

  // Published (by the database until 6.8): dated, and editing warns it goes back for checks
  await publishReview(email, reference);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(card.getByText(/^Published \d{1,2} \w{3} \d{4}$/)).toBeVisible();
  await expect(card.getByText("Editing sends it for checks again.")).toBeVisible();
  await card.getByRole("link", { name: "Edit review" }).click();
  await expect(page.getByText("Saving sends it for checks again.")).toBeVisible();
  await axeAtEachWidth(page);
});
