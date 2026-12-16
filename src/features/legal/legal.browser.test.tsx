import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "vitest-browser-react";

import { attachPosthog } from "#/lib/analytics";
import { CLOSURE_WINDOW_DAYS, PRIVACY_EMAIL, RETENTION } from "#/server/account/constants";

import { CookiesPage } from "./CookiesPage";
import { COOKIES } from "./cookies";
import { TRUST_DEVICE_MAX_AGE_S } from "#/server/auth/two-factor-constants";

import { PrivacyNotice } from "./PrivacyNotice";

describe("PrivacyNotice", () => {
  it("names the controller and its contact as a mailto link", async () => {
    await render(<PrivacyNotice />);
    await expect.element(page.getByRole("heading", { level: 1, name: /privacy/i })).toBeVisible();
    await expect.element(page.getByText("OpsEd Solutions", { exact: false }).first()).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: PRIVACY_EMAIL }).first())
      .toHaveAttribute("href", `mailto:${PRIVACY_EMAIL}`);
  });

  it("says a quote notes the kind of site that sent you, not the address (6.14)", async () => {
    await render(<PrivacyNotice />);
    await expect
      .element(
        page.getByText(
          "We note the kind of site that sent you to us (for example a comparison site or an advert), not the address.",
          { exact: false },
        ),
      )
      .toBeVisible();
  });

  it("names every processor and where", async () => {
    await render(<PrivacyNotice />);
    for (const name of ["Vercel", "Neon", "Resend", "PostHog", "Google", "Cloudflare"]) {
      await expect
        .element(page.getByRole("cell", { name: new RegExp(name) }).first())
        .toBeVisible();
    }
    await expect.element(page.getByText("London", { exact: false }).first()).toBeVisible();
    await expect.element(page.getByText("United States", { exact: false }).first()).toBeVisible();
  });

  it("names Anthropic, which runs Kerbie (7.4, decision 17)", async () => {
    await render(<PrivacyNotice />);
    const row = page.getByRole("row", { name: /Anthropic/ });
    await expect.element(row).toBeVisible();
    await expect
      .element(
        row.getByRole("cell", {
          name: "Runs Kerbie, our AI assistant. Gets your messages, and when you’re signed in, the policy, document and claim details Kerbie looks up to answer. It doesn’t keep them to train its models.",
          exact: true,
        }),
      )
      .toBeVisible();
    await expect
      .element(row.getByRole("cell", { name: "United States", exact: true }))
      .toBeVisible();
  });

  it("builds the retention table from RETENTION and labels it illustrative", async () => {
    await render(<PrivacyNotice />);
    const table = page.getByRole("table", { name: /how long we keep/i });
    await expect.element(table).toBeVisible();
    await expect
      .element(table.getByText(`${RETENTION.insuranceRecordsYears} years`, { exact: false }))
      .toBeVisible();
    await expect
      .element(table.getByText(`${RETENTION.securityEventsMonths} months`, { exact: false }))
      .toBeVisible();
    await expect.element(page.getByText(/illustrative/i).first()).toBeVisible();
  });

  it("gives the closure window, what is kept, and that deletion of security events is not automatic yet", async () => {
    await render(<PrivacyNotice />);
    await expect
      .element(page.getByText(`${CLOSURE_WINDOW_DAYS} days`, { exact: false }).first())
      .toBeVisible();
    await expect.element(page.getByText(/Automatic deletion is not in place yet/)).toBeVisible();
  });

  it("states the closure rules as they are: policy, payment or bundle, and which quotes stay", async () => {
    await render(<PrivacyNotice />);
    const closing = page.getByRole("region", { name: "Closing your account" });
    // Records on file are a policy, a payment or a bundle (4.7 decision 2), not claims
    await expect
      .element(closing.getByText(/never had a policy, a payment or a bundle/))
      .toBeVisible();
    await expect
      .element(closing.getByText(/no policies, payments or claims/))
      .not.toBeInTheDocument();
    // An unbought quote with a payment or a bundle is kept (call 9)
    await expect
      .element(closing.getByText(/quotes you never bought, unless a payment or a bundle/))
      .toBeVisible();
    // Insurance records and the customer details on them, for the insurance-records period
    await expect
      .element(
        closing.getByText(
          new RegExp(
            `customer details attached to them \\(name, address and date of birth\\) for ${RETENTION.insuranceRecordsYears} years`,
          ),
        ),
      )
      .toBeVisible();
    await expect
      .element(closing.getByText(/for the periods in the table above/))
      .not.toBeInTheDocument();
  });

  it("links to closing the account and to the cookies page, the ICO, and says when it changed", async () => {
    await render(<PrivacyNotice />);
    await expect
      .element(page.getByRole("link", { name: /close your account/i }))
      .toHaveAttribute("href", "/account/close");
    await expect
      .element(page.getByRole("link", { name: /cookies page/i }).first())
      .toHaveAttribute("href", "/cookies");
    await expect
      .element(page.getByRole("link", { name: /ICO|Information Commissioner/ }).first())
      .toHaveAttribute("href", "https://ico.org.uk/make-a-complaint/");
    await expect.element(page.getByText(/Last updated/)).toBeVisible();
  });
});

describe("CookiesPage", () => {
  it("lists one row per cookie", async () => {
    await render(<CookiesPage />);
    const table = page.getByRole("table", { name: /cookies/i });
    for (const cookie of COOKIES) {
      await expect
        .element(table.getByRole("cell", { name: cookie.name, exact: true }))
        .toBeVisible();
    }
    expect(table.getByRole("row").elements()).toHaveLength(COOKIES.length + 1);
    await expect
      .element(table.getByText(`${TRUST_DEVICE_MAX_AGE_S / 86400} days`, { exact: false }))
      .toBeVisible();
  });

  it("says when PostHog isn't running, in place of the button", async () => {
    attachPosthog(undefined);
    await render(<CookiesPage />);
    await expect
      .element(page.getByRole("button", { name: "Cookie settings" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText(/analytics isn.t running/i)).toBeVisible();
  });

  it("reopens the consent bar from the Cookie settings button", async () => {
    const client = {
      get_explicit_consent_status: () => "granted",
      clear_opt_in_out_capturing: vi.fn(),
      stopSessionRecording: vi.fn(),
      startSessionRecording: vi.fn(),
      onFeatureFlags: vi.fn(() => () => {}),
      capture: vi.fn(),
    };
    attachPosthog(client as never);
    await render(<CookiesPage />);
    await page.getByRole("button", { name: "Cookie settings" }).click();
    expect(client.clear_opt_in_out_capturing).toHaveBeenCalledOnce();
    attachPosthog(undefined);
  });
});
