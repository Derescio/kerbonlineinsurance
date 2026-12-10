import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { expectCdnCached } from "./cdn-cache";
import { confirmEmailInDatabase, databaseUrl } from "./db";
import { payWithTestCard } from "./stripe";
import { withCompleteJourney } from "./quote-journey";

// Buying a car quote (5.6): a complete journey → Choose cover → the gate, where a guest creates an
// account (the sign-up saves the quote against it, decision 1) → confirm the email → log in to Your
// saved quotes → Confirm and pay, monthly → Continue to payment → Stripe's embedded form, with the card that pays → You're covered → the
// policy on /account → its page, its certificate, Policies and Documents (6.2) → the saved quote
// shows "Bought". At phone width, with axe on each page at 390, 768 and 1440 px. Like 4.7's delete test, it needs
// E2E_DATABASE_URL (e2e/db.ts) to confirm its own sign-up and a Stripe test publishable key, and
// skips without either.

// The deploy under test must be built with the same test publishable key (5.6b), and its webhook
// must reach it (`stripe listen`, or the sandbox's endpoint), so You're covered can confirm
const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";

const PASSWORD = "kerb e2e password 2026";
const PHONE = { width: 390, height: 900 };
const WIDTHS = [390, 768, 1440];

/** axe at phone, tablet and laptop widths (5.4b, call 12), then back to the phone */
async function expectNoSeriousAxeViolationsAtEachWidth(page: Page) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
  await page.setViewportSize(PHONE);
}

test("a guest creates an account mid-quote, pays monthly, and finds the policy on their account", async ({
  page,
}) => {
  test.skip(
    !databaseUrl,
    "E2E_DATABASE_URL isn't set, so the run can't confirm the new account's email",
  );
  test.skip(
    !STRIPE_KEY.startsWith("pk_test_"),
    "VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY isn't a test publishable key (pk_test_…), so Stripe's form can't be filled",
  );
  test.setTimeout(180_000);
  const email = `delivered+e2e-buy-${Date.now()}@resend.dev`;

  await page.setViewportSize(PHONE);
  await withCompleteJourney(page);

  // 1. Your quote → Choose cover → Continue → Continue with car only
  await page.goto("/quote/car?postcode=E8+3RL&step=quote");
  await expect(page.getByRole("heading", { name: "Your Comprehensive price" })).toBeVisible();
  await page.getByRole("button", { name: "Choose cover" }).click();
  await expect(page).toHaveURL(/step=cover/);
  await page
    .getByRole("button", { name: /^Continue with (Essential|Comprehensive|Plus)$/ })
    .click();
  await expect(page).toHaveURL(/step=add-home/);
  await page.getByRole("button", { name: "Continue with car only" }).click();

  // 2. The gate: sign in first, with a link to create an account
  await expect(page).toHaveURL(/step=buy/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Sign in before you pay" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your cover is waiting" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(/auth=signup/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Create your account to continue" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "New to Kerb?" })).toBeVisible();
  // Turnstile's widget can keep the network busy, so wait for its token, not network idle
  await expect(page.locator('[name="cf-turnstile-response"]')).not.toHaveValue("", {
    timeout: 15_000,
  });
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  await page.getByLabel("Full name").fill("Alex Morgan");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Create a password").fill(PASSWORD);
  await page.getByText("I agree to the terms of use").click();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  await expect(
    page.getByText(
      "Your quote is saved to your new account. Confirm your email, sign in, and you’ll find it under My quotes.",
    ),
  ).toBeVisible();

  // 3. Confirm the email in the database
  await confirmEmailInDatabase(email);

  // 4. Log in, on the way to Your saved quotes
  await page.goto("/login?redirect=/quote/retrieve");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/quote\/retrieve$/);

  // 5. The quote the sign-up saved is ready to buy. The sign-up saves it after its response, so
  // it can land a moment after the login: reload until it's there
  await expect(page.getByRole("heading", { level: 1, name: "My quotes" })).toBeVisible();
  const saved = page.getByRole("article", { name: /^Quote KRB-Q-\d{5}$/ });
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("Saved quotes · Alex Morgan")).toBeVisible({ timeout: 2_000 });
    await expect(saved).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(saved).toContainText("Ready to buy");
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);
  await saved.getByRole("link", { name: "Continue quote" }).click();

  // 6. Confirm and pay: monthly, both boxes, then Stripe's embedded form
  await expect(page).toHaveURL(/\/quote\/pay\//);
  await expect(page.getByRole("heading", { level: 1, name: "Confirm and pay" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  await page.getByText("Pay monthly").click();
  await expect(page.getByRole("radio", { name: /Pay monthly/ })).toBeChecked();
  await page.getByText("I confirm my details are correct").click();
  await page.getByText("I agree to the policy terms and understand my cover").click();
  await page.getByRole("button", { name: "Continue to payment" }).click();

  // Stripe's form (test mode), as a UK customer: e2e/stripe.ts
  await payWithTestCard(page, { name: "Alex Morgan", email });
  // A rejected submit (a missed field) fails here, not at You're covered
  await expect(page).toHaveURL(/\/quote\/covered\//, { timeout: 60_000 });

  // 7. You're covered, with the policy reference
  await expect(page).toHaveURL(/\/quote\/covered\//);
  await expect(page.getByRole("heading", { level: 1, name: "You’re covered" })).toBeVisible();
  await expect(page.getByText("Payment successful")).toBeVisible();
  const policy = page.getByRole("region", { name: /^Policy KRB-\d{6}$/ });
  await expect(policy).toHaveCount(1);
  const reference = (await policy.getAttribute("aria-label"))!.replace("Policy ", "");
  await expect(policy).toContainText(reference);
  await expect(
    page.getByText(
      /^£[\d,]+\.\d{2} paid today, then 11 monthly payments of £[\d,]+\.\d{2} · Visa ending 4242$/,
    ),
  ).toBeVisible();
  await expect(page.getByText(`A confirmation has been sent to ${email}.`)).toBeVisible();
  await expect(page.getByRole("link", { name: "View your policy" })).toHaveAttribute(
    "href",
    `/account/policies/${reference}`,
  );
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  // 8. The Overview (6.1): the car by name, when cover starts, and the next monthly payment; then settings
  await page.getByRole("link", { name: "Go to my account" }).click();
  await expect(page).toHaveURL(/\/account$/);
  const policies = page.getByRole("region", { name: "Your policies" });
  await expect(policies).toContainText("Volkswagen Golf");
  // Cover starts tomorrow unless the quote chose today, so the card reads "Starts 11 Dec" (6.3e, #119)
  await expect(policies).toContainText(/Starts \d{1,2} [A-Z][a-z]{2}|Active/);
  await expect(page.getByRole("group", { name: "Next payment" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  // 8a. The policy's page (6.2): opened from its row, with the car, cover and drivers, and the
  // certificate as a PDF; then the Policies and Documents tabs
  await policies.getByRole("link", { name: /Volkswagen Golf/ }).click();
  await expect(page).toHaveURL(new RegExp(`/account/policies/${reference}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Volkswagen Golf" })).toBeVisible();
  await expect(page.getByText(new RegExp(`^${reference} · `))).toBeVisible();
  await expect(page.getByRole("group", { name: "Cover" })).toContainText(
    /Essential|Comprehensive|Plus/,
  );
  await expect(page.getByRole("region", { name: "Drivers" })).toContainText("Main driver");
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);
  const [certificate] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Certificate", exact: true }).click(),
  ]);
  expect(certificate.suggestedFilename()).toBe(`Kerb-${reference}-certificate.pdf`);

  const accountNav = page.getByRole("navigation", { name: "Account" });
  await accountNav.getByRole("link", { name: "Policies" }).click();
  await expect(page).toHaveURL(/\/account\/policies$/);
  await expect(page.getByRole("link", { name: /Volkswagen Golf/ })).toHaveAttribute(
    "href",
    `/account/policies/${reference}`,
  );
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  await accountNav.getByRole("link", { name: "Documents" }).click();
  await expect(page).toHaveURL(/\/account\/documents$/);
  const documents = page.getByRole("region", { name: "Volkswagen Golf" });
  await expect(documents).toContainText("Certificate of motor insurance");
  await expect(documents).toContainText("Policy schedule");
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  await page.getByRole("button", { name: /account menu$/ }).click();
  await page.getByRole("link", { name: "Account settings" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);
  // Settings opens on Personal details; ways to log in moved to Security in 6.3 (#113)
  await expect(page.getByRole("heading", { level: 2, name: "Personal details" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);

  // 8b. The public home page is still cached, and its header says My account (decision 8)
  const home = await page.goto("/");
  await expectCdnCached(page.request, "/", home);
  await expect(page.getByRole("button", { name: "My account" })).toBeVisible();

  // 9. The saved quote now shows "Bought", with the policy
  await page.goto("/quote/retrieve");
  await expect(saved).toContainText("Bought");
  await expect(saved).toContainText("Your policy");
  await expect(saved).toContainText(reference);
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolationsAtEachWidth(page);
});
