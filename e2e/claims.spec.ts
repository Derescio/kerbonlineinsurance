import { expect, test, type Page } from "@playwright/test";

import { expectNoSeriousAxeViolations } from "./axe";
import { buyCarPolicy, buyHomePolicy } from "./buy-policy";
import { backdatePolicy, databaseUrl } from "./db";

// Starting a claim (6.4): a car claim from the policy page, saved and resumed; a home claim from
// the Claims tab; deleting a draft. Finishing one (6.5): the car claim gets two photos and a PDF,
// is reviewed and submitted; the home claim is submitted with no files. The uploads go to the
// `kerb-dev` R2 bucket, so the run needs the R2_* values in .env.local. Each policy is moved 20 days into its term, since a claim needs
// cover that has started. Like the other account specs it needs E2E_DATABASE_URL and a Stripe test
// publishable key (to buy the policy), and skips without them. axe on each page at 390, 768 and
// 1440 px.

const STRIPE_KEY = process.env.VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";

// The config's Vercel headers go on every request, the uploads' PUTs to R2 included, and the
// bucket's CORS allows only content-type, so its preflight refuses them. Locally there's no Vercel
// to skip, so the spec sends none (6.5).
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

/** The smallest file that starts like a PDF, which is what the server's first-bytes check reads */
const estimatePdf = {
  name: "estimate.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from(
    [
      "%PDF-1.4",
      "1 0 obj << /Type /Catalog >> endobj",
      "trailer << /Root 1 0 R >>",
      "%%EOF",
      "",
    ].join("\n"),
  ),
};

const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

test.beforeEach(() => {
  test.skip(!databaseUrl, "E2E_DATABASE_URL isn't set, so the run can't confirm the new account");
  test.skip(!STRIPE_KEY.startsWith("pk_test_"), "No Stripe test publishable key");
});

test("car: start from the policy page, save and exit, resume, add photos and a PDF, review and submit", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const email = `delivered+e2e-claims-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });
  await backdatePolicy(email, reference);

  await page.goto(`/account/policies/${reference}`);
  await page.getByRole("link", { name: "Start a claim" }).click();
  await expect(page.getByRole("heading", { name: "What do you need to claim for?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await axeAtEachWidth(page);
  await page.getByRole("radio", { name: "Collision or vehicle damage" }).click();
  await page.getByRole("button", { name: "Save and exit" }).click();

  await expect(page.getByText("Claim saved as a draft.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "We’ll help you get back on track." }),
  ).toBeVisible();
  await axeAtEachWidth(page);
  await page.getByRole("link", { name: "Continue your claim" }).click();

  await expect(page.getByRole("heading", { name: "What do you need to claim for?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Continue to incident details" }).click();

  await expect(page.getByRole("heading", { name: "Tell us what happened" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Date of incident").fill(today());
  await page.getByLabel("Where did it happen?").fill("A4 Bath Road, Reading");
  await page
    .getByLabel("Describe what happened")
    .fill("Another car reversed into mine at the lights.");
  await page.getByRole("button", { name: "Another vehicle involved" }).click();
  await page.getByRole("group", { name: "Person 1" }).getByLabel("Name").fill("Sam Lee");
  await page.getByRole("group", { name: "Person 1" }).getByLabel("Registration").fill("AB12 CDE");
  await axeAtEachWidth(page);
  await page.getByRole("button", { name: "Continue to documents" }).click();

  // Step 3 (6.5)
  await expect(page.getByRole("heading", { name: "Add photos and documents" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await axeAtEachWidth(page);
  const photos = page.getByRole("region", { name: "Damage photos" });
  await page
    .getByLabel("Choose photos", { exact: true })
    .setInputFiles([await photo(page, "front.jpg"), await photo(page, "rear.jpg")]);
  // Only a stored photo has Remove; a preview shows while it uploads
  await expect(photos.getByRole("button", { name: "Remove photo 2" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(photos.getByText("2 of 10")).toBeVisible();
  const docs = page.getByRole("region", { name: "Documents" });
  await page.getByLabel("Choose PDFs", { exact: true }).setInputFiles(estimatePdf);
  await expect(docs.getByText(/Uploaded/)).toBeVisible({ timeout: 30_000 });
  await axeAtEachWidth(page);
  await page.getByRole("button", { name: "Continue to review" }).click();

  // Step 4
  await expect(page.getByRole("heading", { name: "Review your claim" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const reviewed = page.getByRole("region", { name: "Documents" });
  await expect(reviewed.getByRole("img", { name: "Photo 2" })).toBeVisible();
  await expect(reviewed.getByRole("button", { name: /^Document_1_KRB-C-\d{5}$/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Other people involved" })).toContainText(
    "Sam Lee",
  );
  await axeAtEachWidth(page);
  await page.getByText("Accuracy declaration").click();
  await page.getByRole("button", { name: "Submit claim" }).click();

  // Submitted
  await expect(page.getByRole("heading", { name: "We’ve received your claim" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/^Claim KRB-C-\d{5}$/)).toBeVisible();
  await axeAtEachWidth(page);
  await page.getByRole("link", { name: "Back to claims" }).click();
  await expect(page.getByText("Received", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue your claim" })).toHaveCount(0);
});

test("home: start from the Claims tab", async ({ page }) => {
  test.setTimeout(240_000);
  const email = `delivered+e2e-claims-${Date.now()}@resend.dev`;
  const reference = await buyHomePolicy(page, { email });
  await backdatePolicy(email, reference);

  await page.goto("/account");
  await page
    .getByRole("navigation", { name: "Account" })
    .getByRole("link", { name: "Claims" })
    .click();
  await page.getByRole("link", { name: "Start a new claim" }).click();
  await expect(page.getByRole("heading", { name: "What do you need to claim for?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("radio", { name: "Escape of water" }).click();
  await page.getByRole("button", { name: "Continue to incident details" }).click();

  await expect(page.getByRole("heading", { name: "Tell us what happened" })).toBeVisible();
  await expect(page.getByLabel("Where did it happen?")).not.toHaveValue("");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Date of incident").fill(today());
  await page.getByLabel("Describe what happened").fill("A pipe burst under the kitchen sink.");
  await page.getByRole("button", { name: "Continue to documents" }).click();

  // 6.5: no files, straight to review and submit
  await expect(page.getByRole("heading", { name: "Add photos and documents" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/like a burst pipe or a forced lock/)).toBeVisible();
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(page.getByRole("heading", { name: "Review your claim" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("No photos added")).toBeVisible();
  await page.getByText("Accuracy declaration").click();
  await page.getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByRole("heading", { name: "We’ve received your claim" })).toBeVisible({
    timeout: 30_000,
  });

  // A sent claim's steps go to its Submitted page
  const submitted = page.url();
  await page.goto(submitted.replace(/\/submitted$/, "/review"));
  await expect(page).toHaveURL(submitted);
  await expect(page.getByRole("heading", { name: "We’ve received your claim" })).toBeVisible();
});

test("delete a draft", async ({ page }) => {
  test.setTimeout(240_000);
  const email = `delivered+e2e-claims-${Date.now()}@resend.dev`;
  const reference = await buyCarPolicy(page, { email, plan: "annual" });
  await backdatePolicy(email, reference);

  await page.goto(`/account/claims/new?policy=${reference}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("radio", { name: "Glass damage" }).click();
  await page.getByRole("button", { name: "Save and exit" }).click();
  await expect(page.getByText("Claim saved as a draft.")).toBeVisible();
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: "Delete draft" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete draft" }).click();
  await expect(page.getByText("Draft deleted.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue your claim" })).toHaveCount(0);
});
