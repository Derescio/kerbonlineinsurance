import { expect, test, type Page } from "@playwright/test";

import { totpNow } from "../src/test/totp";
import { expectNoSeriousAxeViolations } from "./axe";
import { confirmEmailInDatabase, databaseUrl, deactivateStaff, makeStaffAdmin } from "./db";
import { withCompleteJourney } from "./quote-journey";
import { payWithTestCard } from "./stripe";

// The staff referral queue (6.11): the phase's journey, "a car quote is referred → a handler
// approves it with a loading → the customer buys it". The customer quotes a 2022 Mercedes-AMG
// A 45 S (insurance group 47; car v1 refers at 45), sends it for review and sees it under review
// on My quotes. A new account is made staff and set up with two-factor, opens the referral from
// the queue's link, and approves it with a 20% loading. The customer's card turns ready at the
// loaded price with its history line, and they buy it with the Stripe test card. axe on the queue,
// the referral page and the approve dialog at 390, 768 and 1440 px. The staff account is
// deactivated at the end, so none stays live on `dev`. Needs E2E_DATABASE_URL and a Stripe test
// publishable key, like the other account specs.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
const PASSWORD = "kerb e2e password 2026";
const AMG = {
  make: "Mercedes-Benz",
  model: "A-Class",
  year: 2022,
  variant: "Mercedes-AMG A 45 S 4MATIC+ auto 5dr",
  fuelType: "petrol",
  doors: 5,
};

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

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new accounts");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("a referred car quote is approved with a loading and the customer buys it", async ({
  page,
  browser,
}) => {
  test.setTimeout(480_000);
  const stamp = Date.now();
  const customerEmail = `delivered+e2e-referred-${stamp}@resend.dev`;
  const staffEmail = `delivered+e2e-underwriter-${stamp}@resend.dev`;

  // 1. The customer's quote is referred, and they send it for review
  await withCompleteJourney(page, { car: AMG });
  await page.goto("/quote/car?postcode=E8+3RL&step=quote");
  await expect(page.getByRole("button", { name: "Sign in to send this for review" })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Sign in to send this for review" }).click();
  await page.getByRole("link", { name: "Create an account" }).click();
  await passTurnstile(page);
  await page.getByLabel("Full name").fill("Alex Morgan");
  await page.getByLabel("Email address").fill(customerEmail);
  await page.getByLabel("Create a password").fill(PASSWORD);
  await page.getByText("I agree to the terms of use").click();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  await confirmEmailInDatabase(customerEmail);

  await page.goto("/login?redirect=/quote/retrieve");
  await page.getByLabel("Email address").fill(customerEmail);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  // Signed in first, by path and heading: "/login?redirect=/quote/retrieve" ends the same way, and
  // a reload while the log-in is in flight cancels it
  await expect(page).toHaveURL((url) => url.pathname === "/quote/retrieve", { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "My quotes" })).toBeVisible();
  const card = page.getByRole("article", { name: /^Quote KRB-Q-\d{5}$/ });
  await expect(async () => {
    await page.reload();
    await expect(card).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(card.getByText("Under review")).toBeVisible();
  await expect(
    card.getByText("We need to check a couple of things before we can offer cover."),
  ).toBeVisible();
  const reference = (await card.getAttribute("aria-label"))!.replace("Quote ", "");

  // 2. A new account, made staff, logs in and sets up two-factor
  const staffContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const staff = await staffContext.newPage();
  try {
    await staff.goto("/signup");
    await staff.getByLabel("Full name").fill("Sam Patel");
    await staff.getByLabel("Email address").fill(staffEmail);
    await staff.getByLabel("Create a password").fill(PASSWORD);
    await staff.getByText("I agree to the terms of use").click();
    await passTurnstile(staff);
    await staff.getByRole("button", { name: "Create account" }).click();
    await expect(staff.getByText("Check your inbox")).toBeVisible();
    await confirmEmailInDatabase(staffEmail);
    await makeStaffAdmin(staffEmail, "Sam Patel");

    await staff.goto("/login");
    await staff.getByLabel("Email address").fill(staffEmail);
    await staff.getByLabel("Password").fill(PASSWORD);
    await staff.getByRole("button", { name: "Log in" }).click();
    await expect(staff).toHaveURL(/\/account\/two-factor\?redirect=/);
    await staff.getByRole("button", { name: "Set up two-factor" }).click();
    await staff.getByLabel("Password").fill(PASSWORD);
    await staff.getByRole("button", { name: "Continue" }).click();
    const key = (await staff.locator(".auth-setup-key__key").innerText()).replace(/\s+/g, "");
    let lastCode = await totpNow(key);
    await staff.getByLabel("Then enter the 6-digit code it shows").fill(lastCode);
    await staff.getByRole("button", { name: "Turn on two-factor" }).click();
    await staff.getByText("I've saved these somewhere safe").click();
    await staff.getByRole("button", { name: "Done" }).click();
    await expect(staff).toHaveURL(/\/staff\/claims|\/login\/two-factor/);
    if (/\/login\/two-factor/.test(staff.url())) {
      lastCode = await freshCode(key, lastCode);
      await staff.getByLabel("6-digit code").fill(lastCode);
      await staff.getByRole("button", { name: "Verify" }).click();
      await expect(staff).toHaveURL(/\/staff\/claims/);
    }

    // 3. The queue: Referrals in the nav, the Waiting tab, then the referral itself
    await staff
      .getByRole("navigation", { name: "Staff tools" })
      .getByRole("link", { name: /^Referrals/ })
      .first()
      .click();
    await expect(staff).toHaveURL((url) => url.pathname === "/staff/referrals");
    await expect(staff.getByRole("heading", { level: 1, name: "Referrals" })).toBeVisible();
    await expect(
      staff
        .getByRole("navigation", { name: "Referral status" })
        .getByRole("link", { name: /^Waiting/ }),
    ).toHaveAttribute("aria-current", "page");
    await staff.waitForLoadState("networkidle");
    await axeAtEachWidth(staff);
    // dev's queue is long and oldest first, so the spec's own referral is opened by its link
    await staff.goto(`/staff/referrals/${reference}/car`);
    await expect(
      staff.getByRole("heading", { level: 1, name: `${reference} · Car` }),
    ).toBeVisible();
    await expect(
      staff.getByText(/^Insurance group 47, above the referral line of 45$/),
    ).toBeVisible();
    await staff.waitForLoadState("networkidle");
    await axeAtEachWidth(staff);

    // 4. Approve with a 20% loading
    const actions = staff.getByRole("region", { name: "Referral actions" });
    await actions.getByRole("button", { name: "Approve" }).click();
    const approve = staff.getByRole("dialog", { name: `Approve ${reference} · Car` });
    await approve.getByRole("textbox", { name: "Loading" }).fill("20");
    await expect(
      approve.getByText(/^New price £[\d,]+\.\d{2} a year \(was £[\d,]+\.\d{2}\)$/),
    ).toBeVisible({
      timeout: 15_000,
    });
    await axeAtEachWidth(staff);
    const button = approve.getByRole("button", { name: /^Approve at £[\d,]+\.\d{2}$/ });
    const price = (await button.innerText()).replace("Approve at ", "");
    await button.click();
    const confirm = staff.getByRole("dialog", { name: "Confirm it's you" });
    const toast = staff.getByText(`${reference} approved at ${price}.`);
    await expect(toast.or(confirm)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) {
      lastCode = await freshCode(key, lastCode);
      await confirm.getByLabel("6-digit code").fill(lastCode);
      await confirm.getByRole("button", { name: "Confirm" }).click();
      await expect(toast).toBeVisible({ timeout: 30_000 });
    }
    await expect(staff.getByText("Approved +20%").first()).toBeVisible();

    // 5. The customer's card is ready at the loaded price, with its history, and they buy it
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(card.getByText("Ready to buy")).toBeVisible();
    await expect(card.getByText(price)).toBeVisible();
    await expect(
      card.getByText(
        /^Referred \d{1,2} [A-Z][a-z]{2} · Reviewed \d{1,2} [A-Z][a-z]{2} · Approved$/,
      ),
    ).toBeVisible();
    await card.getByRole("link", { name: "Continue quote" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Confirm and pay" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.getByText("I confirm my details are correct").click();
    await expect(
      page.getByRole("checkbox", { name: "I confirm my details are correct" }),
    ).toBeChecked();
    await page.getByText("I agree to the policy terms and understand my cover").click();
    await expect(
      page.getByRole("checkbox", { name: "I agree to the policy terms and understand my cover" }),
    ).toBeChecked();
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await payWithTestCard(page, { name: "Alex Morgan", email: customerEmail });
    await expect(page).toHaveURL(/\/quote\/covered\//, { timeout: 60_000 });
    await expect(page.getByRole("region", { name: /^Policy KRB-\d{6}$/ })).toBeVisible();
  } finally {
    await deactivateStaff(staffEmail);
    await staffContext.close();
  }
});
