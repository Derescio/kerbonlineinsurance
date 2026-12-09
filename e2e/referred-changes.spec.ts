import { expect, test, type Page } from "@playwright/test";

import { totpNow } from "../src/test/totp";
import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import { confirmEmailInDatabase, databaseUrl, deactivateStaff, makeStaffAdmin } from "./db";
import { payWithTestCard } from "./stripe";

// Referred policy changes (6.11b): the phase's journey, "a referred change → approved with a
// loading → the customer confirms and pays". An annual customer replaces their Golf with a 2022
// Mercedes-AMG A 45 S (insurance group 47; car v1 refers at 45) and sends the change for review. A
// new account is made staff and set up with two-factor, finds the change under Policy changes, and
// approves it at +20%. The customer confirms the approved change, pays the top-up in Stripe's
// embedded form, and the policy shows the Mercedes; adding a driver then prices without referring.
// axe on the review dialog, the waiting card, the queue, the change page and the approve dialog at
// 390, 768 and 1440 px. The staff account is deactivated at the end. Needs E2E_DATABASE_URL and a
// Stripe test publishable key, like the other account specs.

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

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new accounts");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("a referred car change is approved with a loading, and the customer confirms and pays", async ({
  page,
  browser,
}) => {
  test.setTimeout(600_000);
  const stamp = Date.now();
  const customerEmail = `delivered+e2e-changereview-${stamp}@resend.dev`;
  const staffEmail = `delivered+e2e-changeunderwriter-${stamp}@resend.dev`;

  // 1. An annual customer replaces their car with a high-group one and sends it for review
  const reference = await buyCarPolicy(page, { email: customerEmail, plan: "annual" });
  await page.goto(`/account/policies/${reference}`);
  await expect(page.getByRole("heading", { name: "Make a change" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page
    .getByRole("region", { name: "Make a change" })
    .getByRole("button", { name: /Change car/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Change car" });
  await dialog.getByRole("button", { name: "Choose my car manually" }).click();
  await dialog.getByLabel("Make").selectOption({ label: "Mercedes-Benz" });
  await dialog.getByLabel("Model").selectOption({ label: "A-Class" });
  await dialog.getByLabel("Year").selectOption({ label: "2022" });
  await dialog
    .getByLabel("Variant")
    .selectOption({ label: "Mercedes-AMG A 45 S 4MATIC+ auto 5dr" });
  await dialog.getByLabel("Current mileage").fill("9,400");
  await expect(dialog.getByText("We need to check this change before we can make it.")).toBeVisible(
    { timeout: 30_000 },
  );
  await expect(
    dialog.getByText("The car’s insurance group is above what we can cover online."),
  ).toBeVisible();
  await axeAtEachWidth(page);
  await dialog.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByText("Your change has been sent for review")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Change waiting for review")).toBeVisible();
  await expect(page.getByText(/Replace car with Mercedes-Benz A-Class · sent /)).toBeVisible();
  await axeAtEachWidth(page);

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

    // 3. The queue's Policy changes, then the change by its link
    await staff.goto(`/staff/referrals?type=change&q=${reference}`);
    await expect(staff.getByRole("heading", { level: 1, name: "Referrals" })).toBeVisible();
    await expect(staff.getByRole("combobox", { name: "Type" })).toHaveValue("change");
    const link = staff.getByRole("link", { name: `${reference} · Car` });
    await expect(link).toBeVisible();
    await staff.waitForLoadState("networkidle");
    await axeAtEachWidth(staff);
    await link.click();
    await expect(
      staff.getByRole("heading", { level: 1, name: `${reference} · Policy change` }),
    ).toBeVisible();
    await expect(
      staff.getByText(/^Insurance group 47, at or above the referral line of 45$/),
    ).toBeVisible();
    await staff.waitForLoadState("networkidle");
    await axeAtEachWidth(staff);

    // 4. Approve at +20%
    await staff
      .getByRole("region", { name: "Change actions" })
      .getByRole("button", { name: "Approve" })
      .click();
    const approve = staff.getByRole("dialog", { name: `Approve ${reference} · Policy change` });
    await approve.getByRole("textbox", { name: "Loading" }).fill("20");
    await expect(
      approve.getByText(/^Customer pays £[\d,]+\.\d{2} today for the rest of the year$/),
    ).toBeVisible({ timeout: 15_000 });
    await axeAtEachWidth(staff);
    await approve.getByRole("button", { name: "Approve at +20%" }).click();
    const confirm = staff.getByRole("dialog", { name: "Confirm it's you" });
    const toast = staff.getByText(`${reference} change approved.`);
    await expect(toast.or(confirm)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) {
      lastCode = await freshCode(key, lastCode);
      await confirm.getByLabel("6-digit code").fill(lastCode);
      await confirm.getByRole("button", { name: "Confirm" }).click();
      await expect(toast).toBeVisible({ timeout: 30_000 });
    }
    await expect(staff.getByText("Approved +20% · waiting for the customer")).toBeVisible();

    // 5. The customer confirms the approved change and pays the top-up
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Your change is approved")).toBeVisible();
    await page.getByRole("button", { name: "Confirm change" }).click();
    const approved = page.getByRole("dialog", { name: "Confirm your approved change" });
    await expect(
      approved
        .getByRole("status")
        .getByText(/^You'll pay £[\d,]+\.\d\d now for the rest of the year$/),
    ).toBeVisible({ timeout: 30_000 });
    await approved.getByRole("button", { name: "Confirm change" }).click();
    await payWithTestCard(page, { name: "Alex Morgan", email: customerEmail });
    await expect(page).toHaveURL(
      (url) => url.pathname === `/account/policies/${reference}` && url.searchParams.has("change"),
      { timeout: 60_000 },
    );
    // The webhook (or the page's own check with Stripe) applies it: refresh until it's the Mercedes
    await expect(async () => {
      await page.reload();
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Mercedes", {
        timeout: 2_000,
      });
    }).toPass({ timeout: 60_000 });

    // 6. The approval stays on the policy: adding a driver prices, without "We need to check"
    await page.waitForLoadState("networkidle");
    await page
      .getByRole("button", { name: /Add a driver/ })
      .first()
      .click();
    const driver = page.getByRole("dialog", { name: "Add a driver" });
    await driver.getByRole("textbox", { name: "First name" }).fill("Arjun");
    await driver.getByRole("textbox", { name: "Last name" }).fill("Patel");
    const dob = driver.getByRole("group", { name: "Date of birth", exact: true });
    await dob.getByRole("textbox", { name: "Day" }).fill("2");
    await dob.getByRole("textbox", { name: "Month" }).fill("11");
    await dob.getByRole("textbox", { name: "Year" }).fill("1989");
    await driver.getByRole("combobox", { name: "Relationship to you" }).selectOption("partner");
    await driver.getByRole("combobox", { name: "Licence" }).selectOption("full_uk");
    const since = driver.getByRole("group", { name: "Full licence since", exact: true });
    await since.getByRole("textbox", { name: "Day" }).fill("1");
    await since.getByRole("textbox", { name: "Month" }).fill("6");
    await since.getByRole("textbox", { name: "Year" }).fill("2015");
    await driver.getByRole("combobox", { name: "Employment status" }).selectOption("employed");
    await expect(
      driver.getByText(/^You'll pay £[\d,]+\.\d\d now for the rest of the year$|^Your price/),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      driver.getByText("We need to check this change before we can make it."),
    ).toHaveCount(0);
  } finally {
    await deactivateStaff(staffEmail);
    await staffContext.close();
  }
});
