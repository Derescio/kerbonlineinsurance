import { expect, test, type Page } from "@playwright/test";

import { totpNow } from "../src/test/totp";
import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy } from "./buy-policy";
import {
  backdateClaim,
  backdatePolicy,
  confirmEmailInDatabase,
  databaseUrl,
  deactivateStaff,
  makeStaffAdmin,
} from "./db";

// The staff claims console (6.10): the phase's journey, "customer submits a claim → handler
// approves it → customer's tracker shows it", carried on to the payout. A customer buys a car
// policy and sends a claim with no files. A new account is made staff, logs in with nowhere asked
// for and is sent to set up two-factor on the way to /staff/claims. It finds the claim at the top
// of Unassigned (backdated to 2020), assigns it to itself, replies, approves, records the
// settlement and marks it paid. The customer's claim page shows each step, the reply in the
// thread and the bell's "Your payout was paid". axe on the queue, the claim page and the dialogs at
// 390, 768 and 1440 px. The staff account is deactivated at the end, so none stays live on `dev`.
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

const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new accounts");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("a handler picks up a claim, approves and pays it, and the customer's tracker follows", async ({
  page,
  browser,
}) => {
  test.setTimeout(480_000);
  const stamp = Date.now();
  const customerEmail = `delivered+e2e-staffclaims-${stamp}@resend.dev`;
  const staffEmail = `delivered+e2e-handler-${stamp}@resend.dev`;
  const replyText = `Thanks, I’ve got your claim. Ref ${stamp % 100000}.`;

  // 1. The customer sends a car claim with no files
  const policy = await buyCarPolicy(page, { email: customerEmail, plan: "annual" });
  await backdatePolicy(customerEmail, policy);
  await page.goto(`/account/policies/${policy}`);
  await page.getByRole("link", { name: "Start a claim" }).click();
  await expect(page.getByRole("heading", { name: "What do you need to claim for?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("radio", { name: "Collision or vehicle damage" }).click();
  await page.getByRole("button", { name: "Continue to incident details" }).click();
  await expect(page.getByRole("heading", { name: "Tell us what happened" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Date of incident").fill(today());
  await page.getByLabel("Where did it happen?").fill("A4 Bath Road, Reading");
  await page
    .getByLabel("Describe what happened")
    .fill("The car behind didn’t stop at the lights and went into the back of mine.");
  await page.getByRole("button", { name: "Continue to documents" }).click();
  await expect(page.getByRole("heading", { name: "Add photos and documents" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(page.getByRole("heading", { name: "Review your claim" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByText("Accuracy declaration").click();
  await page.getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByRole("heading", { name: "We’ve received your claim" })).toBeVisible({
    timeout: 30_000,
  });
  const claim = /KRB-C-\d{5}/.exec(await page.getByText(/^Claim KRB-C-\d{5}$/).innerText())![0];
  // Unassigned is oldest sent first and `dev` holds many: dated 2020, this one is at the top
  await backdateClaim(customerEmail, claim);

  // 2. A new account, made staff, logs in with nowhere asked for: the landing sends it towards
  // /staff/claims, and the staff area to two-factor set-up first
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
    await expect(staff).toHaveURL(/\/account\/two-factor\?redirect=.*staff%2Fclaims/);
    await staff.getByRole("button", { name: "Set up two-factor" }).click();
    await staff.getByLabel("Password").fill(PASSWORD);
    await staff.getByRole("button", { name: "Continue" }).click();
    const key = (await staff.locator(".auth-setup-key__key").innerText()).replace(/\s+/g, "");
    const firstCode = await totpNow(key);
    // A TOTP code works once: every later prompt needs a code from a newer step than the last
    let lastCode = firstCode;
    await staff.getByLabel("Then enter the 6-digit code it shows").fill(firstCode);
    await staff.getByRole("button", { name: "Turn on two-factor" }).click();
    await staff.getByText("I've saved these somewhere safe").click();
    await staff.getByRole("button", { name: "Done" }).click();
    await expect(staff).toHaveURL(/\/staff\/claims|\/login\/two-factor/);
    if (/\/login\/two-factor/.test(staff.url())) {
      lastCode = await freshCode(key, lastCode);
      await staff.getByLabel("6-digit code").fill(lastCode);
      await staff.getByRole("button", { name: "Verify" }).click();
    }

    // 3. The queue: the claim is on Unassigned's first page (backdated, so near the top)
    await expect(staff).toHaveURL(/\/staff\/claims/);
    await expect(staff.getByRole("heading", { level: 1, name: "Claims" })).toBeVisible();
    await staff.waitForLoadState("networkidle");
    const link = staff.getByRole("link", { name: claim, exact: true });
    await expect(link).toBeVisible();
    await axeAtEachWidth(staff);
    await link.click();

    // 4. Pick it up, reply, approve
    await expect(staff.getByRole("heading", { level: 1, name: claim })).toBeVisible();
    await staff.waitForLoadState("networkidle");
    await axeAtEachWidth(staff);
    const actions = staff.getByRole("region", { name: "Claim actions" });
    await actions.getByRole("button", { name: "Assign to me" }).click();
    await expect(staff.getByText("Assigned to you.")).toBeVisible({ timeout: 30_000 });
    await expect(staff.getByText("Handled by Sam Patel", { exact: false }).first()).toBeVisible();
    await staff.getByRole("textbox", { name: /^Reply to / }).fill(replyText);
    await staff.getByRole("button", { name: "Send reply" }).click();
    await expect(staff.getByText("Reply sent.")).toBeVisible({ timeout: 30_000 });

    await actions.getByRole("button", { name: "Approve" }).click();
    const approve = staff.getByRole("dialog", { name: `Approve ${claim}?` });
    await expect(approve).toBeVisible();
    await axeAtEachWidth(staff);
    await approve.getByRole("button", { name: "Approve" }).click();
    await expect(actions.getByRole("button", { name: "Record settlement" })).toBeVisible({
      timeout: 30_000,
    });

    // 5. Record the settlement (a code may be asked for), then check the customer's tracker
    await actions.getByRole("button", { name: "Record settlement" }).click();
    const settle = staff.getByRole("dialog", { name: "Record settlement" });
    await settle.getByRole("textbox", { name: "Approved amount" }).fill("1,840.00");
    await settle.getByRole("textbox", { name: "Bank account ending" }).fill("4821");
    await axeAtEachWidth(staff);
    await settle.getByRole("button", { name: "Save settlement" }).click();
    const confirm = staff.getByRole("dialog", { name: "Confirm it's you" });
    const saved = staff.getByText("Settlement saved.");
    await expect(saved.or(confirm)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) {
      lastCode = await freshCode(key, lastCode);
      await confirm.getByLabel("6-digit code").fill(lastCode);
      await confirm.getByRole("button", { name: "Confirm" }).click();
      await expect(saved).toBeVisible({ timeout: 30_000 });
    }

    await page.goto(`/account/claims/${claim}`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/^Your payout of £[\d,]+\.\d{2} is scheduled for /)).toBeVisible();
    await expect(page.getByText(replyText)).toBeVisible();

    // 6. Mark as paid
    await actions.getByRole("button", { name: "Mark as paid" }).click();
    const paid = staff.getByRole("dialog", { name: /^Mark £[\d,]+\.\d{2} to .+ as paid\?$/ });
    await expect(paid).toBeVisible();
    await paid.getByRole("button", { name: "Mark as paid" }).click();
    await expect(staff.getByText(`${claim} marked as paid.`)).toBeVisible({ timeout: 30_000 });
    await expect(staff.getByText(/^Paid \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}$/)).toBeVisible();

    // 7. The customer sees Paid, and the bell says so
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/^We paid £[\d,]+\.\d{2} on /)).toBeVisible();
    await page.getByRole("button", { name: /^Updates/ }).click();
    await expect(
      page.getByRole("dialog", { name: "Updates" }).getByText("Your payout was paid"),
    ).toBeVisible();
  } finally {
    await deactivateStaff(staffEmail);
    await staffContext.close();
  }
});
