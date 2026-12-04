import { expect, test, type Locator, type Page } from "@playwright/test";

import { totpNow } from "../src/test/totp";
import { expectNoSeriousAxeViolations } from "./axe";
import {
  confirmEmailInDatabase,
  databaseUrl,
  deactivateStaff,
  makeStaffAdmin,
  sessionCount,
} from "./db";

// Admin users (6.8b). A new account is made an admin in the database and turns on two-factor where
// the staff area sends it (6.8's recipe). A second new account signs in as a customer. The admin
// adds it as a claims handler, adds the admin role, deactivates it (its sessions are gone) and
// reactivates it. axe on the list (390, 768, 1440 px) and on the Add staff and Deactivate dialogs.
// Both accounts are deactivated at the end, so no test staff stay live on `dev`.
// Needs E2E_DATABASE_URL.

const PASSWORD = "kerb e2e password 2026";

async function axeAtEachWidth(page: Page) {
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousAxeViolations(page);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** axe reads colours mid-fade as too faint, so let a dialog's open animation finish first */
async function settled(dialog: Locator) {
  await dialog.evaluate((el) =>
    Promise.all(
      (el.closest("dialog") ?? el).getAnimations({ subtree: true }).map((a) => a.finished),
    ),
  );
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

async function signUp(page: Page, name: string, email: string) {
  await page.goto("/signup");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Create a password").fill(PASSWORD);
  await page.getByText("I agree to the terms of use").click();
  await passTurnstile(page);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  await confirmEmailInDatabase(email);
}

async function logIn(page: Page, email: string, redirect: string) {
  await page.goto(`/login?redirect=${redirect}`);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
}

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new accounts");
});

test("an admin adds staff, changes their roles, deactivates and reactivates them", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  const adminEmail = `delivered+e2e-staffadmin-${stamp}@resend.dev`;
  const newEmail = `delivered+e2e-staffnew-${stamp}@resend.dev`;
  // Unique, so the row is findable among everyone else on `dev`
  const newName = `Sam Patel ${stamp % 100000}`;

  // 1. The account to be added signs up and signs in, as a customer
  await signUp(page, newName, newEmail);
  await logIn(page, newEmail, "/account");
  // Not just "/account": /login?redirect=/account has it too
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/account/);
  expect(await sessionCount(newEmail)).toBeGreaterThan(0);

  const adminContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const admin = await adminContext.newPage();
  try {
    // 2. A new admin turns on two-factor where the staff area sends it
    await signUp(admin, "Rosa Alvarez", adminEmail);
    await makeStaffAdmin(adminEmail, "Rosa Alvarez");
    await logIn(admin, adminEmail, "/admin/users");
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
    await expect(admin).toHaveURL(/\/admin\/users|\/login\/two-factor/);
    if (/\/login\/two-factor/.test(admin.url())) {
      await admin.getByLabel("6-digit code").fill(await freshCode(key, firstCode));
      await admin.getByRole("button", { name: "Verify" }).click();
    }

    // 3. The staff page
    await expect(admin).toHaveURL(/\/admin\/users/);
    await expect(admin.getByRole("heading", { level: 1, name: "Staff" })).toBeVisible();
    await admin.waitForLoadState("networkidle");
    await axeAtEachWidth(admin);

    // 4. Add the new account as a claims handler
    await admin.getByRole("button", { name: "Add staff" }).click();
    const add = admin.getByRole("dialog", { name: "Add staff" });
    await expect(add).toBeVisible();
    await settled(add);
    await expectNoSeriousAxeViolations(admin);
    await add.getByLabel("Email").fill(newEmail);
    await add.getByLabel("Display name").fill(newName);
    await add.getByText("Claims handler", { exact: true }).click();
    await add.getByRole("button", { name: "Add staff" }).click();
    await expect(admin.getByText(`${newName} added as Claims handler (H-`)).toBeVisible();
    const row = admin.getByRole("listitem").filter({ hasText: newName });
    await expect(row.getByText("Claims handler", { exact: true })).toBeVisible();

    // 5. Add the admin role
    await row.getByRole("button", { name: "Change roles" }).click();
    const roles = admin.getByRole("dialog", { name: `Change ${newName}'s roles` });
    await roles.getByText("Admin", { exact: true }).click();
    await roles.getByRole("button", { name: "Save roles" }).click();
    await expect(roles).toHaveCount(0);
    await expect(row.getByText("Admin", { exact: true })).toBeVisible();

    // 6. Deactivate: signed out everywhere, and the row moves to Deactivated
    await row.getByRole("button", { name: "Deactivate" }).click();
    const off = admin.getByRole("dialog", { name: `Deactivate ${newName}?` });
    await expect(off.getByText("They're signed out now", { exact: false })).toBeVisible();
    await expect(off.getByRole("button", { name: "Deactivate" })).toBeEnabled();
    await settled(off);
    await expectNoSeriousAxeViolations(admin);
    await off.getByRole("button", { name: "Deactivate" }).click();
    await expect(off).toHaveCount(0);
    await expect(row).toHaveCount(0);
    // Not the customer page: Better Auth's 5-minute cookie cache can keep it looking signed in
    expect(await sessionCount(newEmail)).toBe(0);

    // 7. Reactivate from the Deactivated tab
    await admin.goto("/admin/users?status=deactivated");
    await admin.waitForLoadState("networkidle");
    const gone = admin.getByRole("listitem").filter({ hasText: newName });
    await gone.getByRole("button", { name: "Reactivate" }).click();
    const back = admin.getByRole("dialog", { name: `Reactivate ${newName}?` });
    await expect(
      back.getByText("They get back their roles: Admin and Claims handler", { exact: false }),
    ).toBeVisible();
    await back.getByRole("button", { name: "Reactivate" }).click();
    await expect(gone).toHaveCount(0);
    await admin.goto("/admin/users");
    await expect(admin.getByRole("listitem").filter({ hasText: newName })).toBeVisible();
  } finally {
    await adminContext.close();
    await deactivateStaff(newEmail);
    await deactivateStaff(adminEmail);
  }
});
