import { expect, test, type Page } from "@playwright/test";

import { totpNow } from "../src/test/totp";
import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import {
  backdateReview,
  confirmEmailInDatabase,
  databaseUrl,
  deactivateStaff,
  makeStaffAdmin,
} from "./db";

// Review moderation (6.8). A customer buys a car policy and sends a review (6.7's journey, without
// a photo). A second, new account is made an admin in the database, turns on two-factor where the
// staff area sends it, and lands on /admin/reviews. It approves the review: the customer's policy
// page says Published and the bell has "Your review is live". It takes the review down with
// "Contains personal details": the customer sees "Not published" with that reason and the bell has
// "We’ve taken your review down". axe on the queue (390, 768, 1440 px), the phone menu and the
// take-down dialog. The admin is deactivated at the end, so no test admin stays live on `dev`.
// Needs E2E_DATABASE_URL and a Stripe test publishable key, like the other account specs.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
const PASSWORD = "kerb e2e password 2026";

async function axeAtEachWidth(page: Page) {
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function passTurnstile(page: Page) {
  await expect(page.locator('[name="cf-turnstile-response"]')).not.toHaveValue("", {
    timeout: 15_000,
  });
}

/** A code from a later 30-second step than `used`: a TOTP code works once */
async function freshCode(key: string, used: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const code = await totpNow(key);
    if (code !== used) return code;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error("No new TOTP code after 40 seconds");
}

/** The customer's policy page review card and the newest bell entry */
async function expectCustomerSees(page: Page, reference: string, status: string, note: string) {
  await page.goto(`/account/policies/${reference}`);
  await page.waitForLoadState("networkidle");
  const card = page.getByRole("region", { name: "Your review" });
  await expect(card.getByText(status)).toBeVisible();
  await page.getByRole("button", { name: /^Updates, \d+ unread$/ }).click();
  await expect(page.getByText(note)).toBeVisible();
  await page.keyboard.press("Escape");
  return card;
}

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new accounts");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("an admin approves a customer's review, then takes it down with a reason", async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const stamp = Date.now();
  const customerEmail = `delivered+e2e-reviews-${stamp}@resend.dev`;
  const adminEmail = `delivered+e2e-moderate-${stamp}@resend.dev`;
  const title = `Claim sorted fast ${stamp % 100000}`;

  // 1. The customer sends a review
  const reference = await buyCarPolicy(page, { email: customerEmail, plan: "annual" });
  await page.goto(`/account/policies/${reference}/review`);
  // This page never goes network-idle on a direct load; the Turnstile token means React is up
  await expect(page.getByRole("heading", { name: "How’s your car insurance?" })).toBeVisible();
  await passTurnstile(page);
  await page.getByRole("radio", { name: "4 stars" }).check();
  await page.getByLabel("Give it a title").fill(title);
  await page
    .getByRole("textbox", { name: "Your review" })
    .fill("Sent photos from my phone the same evening and had the payout within two weeks.");
  await passTurnstile(page);
  await page.getByRole("button", { name: "Send review" }).click();
  await expect(page.getByRole("heading", { name: "Thanks for your review" })).toBeVisible({
    timeout: 30_000,
  });
  // Waiting is oldest first and `dev` holds many: dated 2020, this one is at the top
  await backdateReview(customerEmail, reference);

  // 2. A new account, made an admin, turns on two-factor where the staff area sends it
  const adminContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  // A third, signed-out visitor for /reviews (6.9)
  const visitorContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const visitor = await visitorContext.newPage();
  const admin = await adminContext.newPage();
  try {
    await admin.goto("/signup");
    await admin.getByLabel("Full name").fill("Rosa Alvarez");
    await admin.getByLabel("Email address").fill(adminEmail);
    await admin.getByLabel("Create a password").fill(PASSWORD);
    await admin.getByText("I agree to the terms of use").click();
    await passTurnstile(admin);
    await admin.getByRole("button", { name: "Create account" }).click();
    await expect(admin.getByText("Check your inbox")).toBeVisible();
    await confirmEmailInDatabase(adminEmail);
    await makeStaffAdmin(adminEmail, "Rosa Alvarez");

    await admin.goto("/login?redirect=/admin/reviews");
    await admin.getByLabel("Email address").fill(adminEmail);
    await admin.getByLabel("Password").fill(PASSWORD);
    await admin.getByRole("button", { name: "Log in" }).click();
    await expect(admin).toHaveURL(/\/account\/two-factor\?redirect=/);
    await admin.getByRole("button", { name: "Set up two-factor" }).click();
    await admin.getByLabel("Password").fill(PASSWORD);
    await admin.getByRole("button", { name: "Continue" }).click();
    const key = (await admin.locator(".auth-setup-key__key").innerText()).replace(/\s+/g, "");
    const firstCode = await totpNow(key);
    await admin.getByLabel("Then enter the 6-digit code it shows").fill(firstCode);
    await admin.getByRole("button", { name: "Turn on two-factor" }).click();
    await admin.getByText("I've saved these somewhere safe").click();
    await admin.getByRole("button", { name: "Done" }).click();
    // Either the session counts as having given its code, or the challenge asks for one
    await expect(admin).toHaveURL(/\/admin\/reviews|\/login\/two-factor/);
    if (/\/login\/two-factor/.test(admin.url())) {
      await admin.getByLabel("6-digit code").fill(await freshCode(key, firstCode));
      await admin.getByRole("button", { name: "Verify" }).click();
    }

    // 3. The queue, with the review among the waiting ones (oldest first, so maybe further down)
    await expect(admin).toHaveURL(/\/admin\/reviews/);
    await expect(admin.getByRole("heading", { level: 1, name: "Reviews" })).toBeVisible();
    await admin.waitForLoadState("networkidle");
    await axeAtEachWidth(admin);
    await admin.setViewportSize({ width: 390, height: 900 });
    await admin.getByRole("button", { name: "Menu" }).click();
    await expect(admin.getByRole("dialog", { name: "Menu" })).toBeVisible();
    await expectNoSeriousAxeViolations(admin);
    await admin.keyboard.press("Escape");
    await admin.setViewportSize({ width: 1440, height: 900 });

    const card = admin.getByRole("article", { name: title });
    await expect(card).toBeVisible();
    await expect(card.getByText(`Car insurance · ${reference}`, { exact: false })).toBeVisible();
    await card.getByRole("button", { name: "Approve" }).click();
    await expect(admin.getByText("Review published")).toBeVisible();
    await expect(card).toHaveCount(0);

    // 4. The customer sees it published, and the bell says so
    await expectCustomerSees(page, reference, "Published", "Your review is live");

    // 4b. Anyone sees it on /reviews (6.9): the newest 4-star car review, so on the first page.
    // vp dev has no CDN, so there's no 5-minute cache to wait out.
    await visitor.goto("/reviews?product=car&stars=4");
    await expect(visitor.getByRole("heading", { name: "Car reviews", exact: true })).toBeVisible();
    await expect(visitor.getByRole("article", { name: title })).toBeVisible();

    // 5. Taken down from Published (newest first, so at the top) with a reason
    await admin.goto("/admin/reviews?status=published");
    await admin.waitForLoadState("networkidle");
    const published = admin.getByRole("article", { name: title });
    await published.getByRole("button", { name: "Take down" }).click();
    const dialog = admin.getByRole("dialog", { name: "Take down this review?" });
    await expect(dialog).toBeVisible();
    await expectNoSeriousAxeViolations(admin);
    await dialog.getByText("Contains personal details").click();
    await dialog.getByRole("button", { name: "Take down review" }).click();
    await expect(published).toHaveCount(0);

    // 6. The customer sees it not published, with the reason, and the bell says so
    const review = await expectCustomerSees(
      page,
      reference,
      "Not published",
      "We’ve taken your review down",
    );
    await expect(review.getByText("Contains personal details")).toBeVisible();

    // 7. And it's gone from /reviews (6.9)
    await visitor.goto("/reviews?product=car&stars=4");
    await expect(visitor.getByRole("heading", { name: "Car reviews", exact: true })).toBeVisible();
    await expect(visitor.getByRole("article", { name: title })).toHaveCount(0);
  } finally {
    await visitorContext.close();
    await adminContext.close();
    await deactivateStaff(adminEmail);
  }
});
