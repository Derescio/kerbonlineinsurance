import ExcelJS from "exceljs";
import { expect, test, type Page } from "@playwright/test";

import { totpNow } from "../src/test/totp";
import { expectNoSeriousAxeViolations } from "./axe";
import { confirmEmailInDatabase, databaseUrl, deactivateStaff, makeStaffAdmin } from "./db";

// Staff spreadsheet imports (6.12). A new account is made a data uploader in the database and turns
// on two-factor where the staff area sends it (6.8's recipe); /staff lands it on Imports. It
// downloads the workbook template, fills its three sheets for last month, uploads it and sees three
// ready lines waiting for the pipeline; uploads a CSV with a bad campaign and sees the problem;
// pulls the marketing spend rows through the 6.13 endpoint (with E2E_PIPELINE_KEY) and sees the
// line collected; then withdraws every line. axe on the list (390, 768, 1440 px) and the open
// dialog. The uploader is deactivated at the end. Needs E2E_DATABASE_URL and migrations 0038 and
// 0039 on `dev`; the pull is skipped without E2E_PIPELINE_KEY.

const PASSWORD = "kerb e2e password 2026";
const pipelineKey = process.env.E2E_PIPELINE_KEY;

// The config's Vercel headers go on every request, the upload's PUT to R2 included, and the
// bucket's CORS allows only content-type. Locally there's no Vercel to skip, so send none (as
// claims.spec.ts, 6.5).
if (!process.env.BASE_URL || /localhost|127.0.0.1/.test(process.env.BASE_URL)) {
  test.use({ extraHTTPHeaders: {} });
}

async function passTurnstile(page: Page) {
  await expect(page.locator('[name="cf-turnstile-response"]')).not.toHaveValue("", {
    timeout: 15_000,
  });
}

async function freshCode(key: string, used: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const code = await totpNow(key);
    if (code !== used) return code;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error("No new TOTP code after 40 seconds");
}

/** Last month in London, as the dialog's default: `YYYY-MM` and its Mondays */
/**
 * The oldest month the dialog offers (23 before this one, in London), so a run never replaces a
 * real uploader's recent data on the shared `dev`; and its Mondays
 */
function oldestMonth(): { period: string; label: string; mondays: string[]; firstDay: string } {
  const [year, month] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .split("-")
    .map(Number) as [number, number];
  const start = new Date(Date.UTC(year, month - 1 - 23, 1));
  const period = start.toISOString().slice(0, 7);
  const label = start.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const mondays: string[] = [];
  for (
    let d = new Date(start);
    d.toISOString().slice(0, 7) === period;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    if (d.getUTCDay() === 1) mondays.push(d.toISOString().slice(0, 10));
  }
  return { period, label, mondays, firstDay: `${period}-01` };
}

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
});

test("a data uploader imports a month from the template, sees a bad CSV's problem and withdraws a line", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  const email = `delivered+e2e-importer-${stamp}@resend.dev`;
  const name = `Nadia Brooks ${stamp % 100000}`;
  const month = oldestMonth();

  try {
    // 1. A new data uploader turns on two-factor and lands on Imports
    await page.goto("/signup");
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Create a password").fill(PASSWORD);
    await page.getByText("I agree to the terms of use").click();
    await passTurnstile(page);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Check your inbox")).toBeVisible();
    await confirmEmailInDatabase(email);
    await makeStaffAdmin(email, name, "data_uploader");

    await page.goto("/login?redirect=/staff");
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
    await expect(page).toHaveURL(/\/staff|\/login\/two-factor/);
    if (/\/login\/two-factor/.test(page.url())) {
      await page.getByLabel("6-digit code").fill(await freshCode(key, firstCode));
      await page.getByRole("button", { name: "Verify" }).click();
    }
    await expect(page).toHaveURL(/\/staff\/imports/);
    await expect(page.getByRole("heading", { level: 1, name: "Imports" })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    await expect(nav.getByRole("link")).toHaveText(["Imports"]);

    // 2. The workbook template, filled for last month
    await page.getByRole("button", { name: "Download template" }).click();
    const downloading = page.waitForEvent("download");
    await page.getByRole("link", { name: "Workbook, all datasets (.xlsx)" }).click();
    const template = await downloading;
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(await template.path());
    const campaign = `e2e_${stamp}`;
    for (const [i, monday] of month.mondays.entries()) {
      book
        .getWorksheet("marketing_spend")!
        .addRow([monday, "paid_search", "google", campaign, 1000 + i, 500, 20]);
    }
    book
      .getWorksheet("comparison_site_fees")!
      .addRow([month.mondays[0], "gocompare", "car", 4000, 200, 6, 45000]);
    book
      .getWorksheet("email_campaigns")!
      .addRow([month.firstDay, campaign, "", 1000, 990, 400, 50, 2, 1500]);
    const filled = Buffer.from(await book.xlsx.writeBuffer());

    // 3. Upload it (the pull later asks for rows from 10 minutes before, which covers clock drift)
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    await page.getByRole("button", { name: "Upload file" }).click();
    const dialog = page.getByRole("dialog", { name: "Upload a file" });
    await dialog.getByLabel("Month").selectOption(month.period);
    await dialog.getByLabel("File").setInputFiles({
      name: `kerb-e2e-${stamp}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: filled,
    });
    await expectNoSeriousAxeViolations(page);
    await dialog.getByRole("button", { name: /^Upload( and replace)?$/ }).click();
    await expect(dialog.getByText(`Imported for ${month.label}`)).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Done" }).click();

    const group = page.getByRole("rowgroup", {
      name: `${month.label} upload kerb-e2e-${stamp}.xlsx`,
    });
    await expect(group.getByText("Accepted")).toBeVisible();
    await expect(group.getByText("Ready")).toHaveCount(3);
    await expect(group.getByText("Waiting for the pipeline")).toHaveCount(3);
    await page.waitForLoadState("networkidle");
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoSeriousAxeViolations(page);
    }

    // 4. The pipeline pulls the marketing spend rows through the 6.13 endpoint, following `next`,
    // and the line then reads as collected
    if (pipelineKey) {
      const served: Record<string, unknown>[] = [];
      let next: string | null = `/api/data/v1/imports/marketing_spend?since=${since}`;
      while (next) {
        const response = await page.request.get(next, {
          headers: { authorization: `Bearer ${pipelineKey}` },
        });
        expect(response.status()).toBe(200);
        const body = (await response.json()) as {
          rows: Record<string, unknown>[];
          next: string | null;
        };
        served.push(...body.rows);
        next = body.next;
      }
      const ours = served.filter((row) => row.campaign === campaign);
      expect(ours.map((row) => row.week)).toEqual(month.mondays);
      expect(new Set(ours.map((row) => row._period))).toEqual(new Set([month.period]));
      await page.reload();
      await expect(group.getByRole("cell", { name: /^Collected / })).toHaveCount(1);
      await expect(group.getByText("Waiting for the pipeline")).toHaveCount(2);
    } else {
      test.info().annotations.push({
        type: "skip",
        description: "E2E_PIPELINE_KEY isn't set, so the endpoint pull was skipped",
      });
    }

    // 5. A CSV with a bad campaign is rejected with its problem
    await page.getByRole("button", { name: "Upload file" }).click();
    await dialog.getByLabel("File").setInputFiles({
      name: `email-${stamp}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(
        "send_date,campaign,product,sent,delivered,opened,clicked,unsubscribed,cost_pence\r\n" +
          `${month.firstDay},Black Friday!,home,1,1,1,1,0,1\r\n`,
      ),
    });
    await dialog.getByLabel("Month").selectOption(month.period);
    await dialog.getByLabel("Which dataset is this?").selectOption("email_campaigns");
    await dialog.getByRole("button", { name: /^Upload( and replace)?$/ }).click();
    await expect(dialog.getByText("We couldn’t import this file. Nothing was stored.")).toBeVisible(
      {
        timeout: 30_000,
      },
    );
    await expect(dialog.getByText("campaign must use only a–z, 0–9, - and _")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).last().click();

    // 6. Withdraw every line, so nothing this run stored is left for the pipeline on `dev`
    for (const name of ["Marketing spend", "Comparison site fees", "Email campaigns"]) {
      await group
        .getByRole("button", { name: new RegExp(`^Actions for ${name}, ${month.label}`) })
        .click();
      await page.getByRole("button", { name: "Withdraw", exact: true }).click();
      const withdraw = page.getByRole("dialog", {
        name: `Withdraw ${name.toLowerCase()} for ${month.label}?`,
      });
      await withdraw.getByRole("button", { name: "Withdraw" }).click();
      await expect(
        page.getByText(`Withdrawn: ${name.toLowerCase()}, ${month.label}`),
      ).toBeVisible();
    }
    await expect(group.getByText("Withdrawn", { exact: true })).toHaveCount(3);
  } finally {
    await deactivateStaff(email);
  }
});
