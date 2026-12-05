import { expect, test, type Page } from "@playwright/test";

import { totpNow } from "../src/test/totp";
import { expectNoSeriousAxeViolations } from "./axe";
import { confirmEmailInDatabase, databaseUrl, deactivateStaff, makeStaffAdmin } from "./db";

// The audit log (6.8c). A new account is made an admin in the database (no audit row) and turns on
// two-factor where the staff area sends it (6.8's recipe). It verifies the chain, then finds its
// own audit.verified row through "View activity" on the staff page, and again through the action
// and record filters. axe on the list (390, 768, 1440 px), the verify result and an open row.
// The admin is deactivated at the end, so no test staff stay live on `dev`.
// Needs E2E_DATABASE_URL. On `dev` the chain is shared and live: a broken chain there is a real
// finding, not a flaky test.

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
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
});

test("an admin verifies the chain and finds that check in their own activity", async ({ page }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  const email = `delivered+e2e-auditadmin-${stamp}@resend.dev`;
  // Unique, so the row is findable among everyone else on `dev`
  const name = `Rosa Alvarez ${stamp % 100000}`;

  try {
    // 1. A new admin turns on two-factor where the staff area sends it
    await page.goto("/signup");
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Create a password").fill(PASSWORD);
    await page.getByText("I agree to the terms of use").click();
    await passTurnstile(page);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Check your inbox")).toBeVisible();
    await confirmEmailInDatabase(email);
    await makeStaffAdmin(email, name);

    await page.goto("/login?redirect=/admin/audit");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(/\/account\/two-factor\?redirect=/);
    await page.getByRole("button", { name: "Set up two-factor" }).click();
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
    const key = (await page.locator(".auth-setup-key__key").innerText()).replace(/\s+/g, "");
    const firstCode = await totpNow(key);
    await page.getByLabel("Then enter the 6-digit code it shows").fill(firstCode);
    await page.getByRole("button", { name: "Turn on two-factor" }).click();
    await page.getByText("I've saved these somewhere safe").click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page).toHaveURL(/\/admin\/audit|\/login\/two-factor/);
    if (/\/login\/two-factor/.test(page.url())) {
      await page.getByLabel("6-digit code").fill(await freshCode(key, firstCode));
      await page.getByRole("button", { name: "Verify" }).click();
    }

    // 2. The audit log
    await expect(page).toHaveURL(/\/admin\/audit/);
    await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await axeAtEachWidth(page);

    // 3. Verify chain: intact, and the last-check line names this admin
    await page.getByRole("button", { name: "Verify chain" }).click();
    await expect(page.getByText(/^Chain intact\. [\d,]+ rows? checked/)).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText(`by ${name}: intact`)).toBeVisible();
    await expectNoSeriousAxeViolations(page);

    // 4. View activity on their own staff row shows that check
    await page.goto("/admin/users");
    const own = page.getByRole("listitem").filter({ hasText: name });
    await own.getByRole("link", { name: "View activity" }).click();
    await expect(page).toHaveURL(/\/admin\/audit\?person=/);
    const verified = page.getByRole("row").filter({ hasText: "audit.verified" });
    await expect(verified).toHaveCount(1);
    await expect(verified.getByText(`${name} (H-`)).toBeVisible();

    // 5. The same row through the action and record filters
    await page.goto("/admin/audit");
    // A select changed before hydration has no handler yet
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Action").selectOption("audit.verified");
    await expect(page).toHaveURL(/action=audit\.verified/);
    await page.getByLabel("Record", { exact: true }).selectOption("audit_log");
    await expect(page).toHaveURL(/type=audit_log/);
    const mine = page.getByRole("row").filter({ hasText: `${name} (H-` });
    await expect(mine.first()).toBeVisible();
    await mine.first().getByRole("button", { name: "Show details" }).click();
    await expect(page.getByText("ok yes")).toBeVisible();
    await expectNoSeriousAxeViolations(page);
  } finally {
    await deactivateStaff(email).catch(() => undefined);
  }
});
