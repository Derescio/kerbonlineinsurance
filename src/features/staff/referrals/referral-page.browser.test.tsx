import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { NOT_FRESH } from "../types";
import { ReferralPage, type ReferralPageProps } from "./ReferralPage";
import {
  approvedView,
  businessView,
  carView,
  declinedView,
  fakeActions,
  homeBundleView,
  NOW,
} from "./referrals.fixtures";
import { REFERRAL_DECIDED, type ReferralActions } from "./types";

// A referral in the staff console (6.11, decisions 7–12; frames 370:25256 to 370:28090)

async function show(over: Partial<ReferralPageProps> = {}, width = 1440) {
  await page.viewport(width, 900);
  return renderWithRouter(
    <ReferralPage
      referral={carView}
      actions={fakeActions()}
      now={NOW}
      onChanged={() => {}}
      {...over}
    />,
    "/staff/referrals/KRB-Q-10412/car",
  );
}

const actionsBar = () => page.getByRole("region", { name: "Referral actions" });

describe("the referral page", () => {
  it("waiting shows Approve and Decline", async () => {
    await show();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("KRB-Q-10412 · Car");
    await expect.element(page.getByText("Waiting 6 days")).toBeVisible();
    await expect.element(actionsBar().getByRole("button", { name: "Approve" })).toBeVisible();
    await expect.element(actionsBar().getByRole("button", { name: "Decline" })).toBeVisible();
    await expect
      .element(page.getByText("Insurance group 50, above the referral line of 40"))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "← Referrals" }))
      .toHaveAttribute("href", "/staff/referrals");
  });

  it("car shows the car and drivers, and the price", async () => {
    await show();
    const car = page.getByRole("region", { name: "The car" });
    await expect.element(car.getByText("Porsche 911 Carrera 3.0")).toBeVisible();
    await expect.element(car.getByText("Group 50")).toBeVisible();
    const drivers = page.getByRole("region", { name: "Drivers" });
    await expect.element(drivers.getByText("Marcus Hale")).toBeVisible();
    await expect
      .element(drivers.getByText("Main driver · 46 · 24 years’ licence · No claims"))
      .toBeVisible();
    await expect
      .element(drivers.getByText("Spouse · 44 · 22 years’ licence · No claims"))
      .toBeVisible();
    const price = page.getByRole("region", { name: "The price" });
    await expect.element(price.getByText("£2,304.20")).toBeVisible();
    await expect.element(price.getByText("Rating version car v2")).toBeVisible();
  });

  it("one year's licence reads singular (preview check)", async () => {
    const risk = carView.risk as Extract<NonNullable<typeof carView.risk>, { kind: "car" }>;
    await show({
      referral: {
        ...carView,
        risk: {
          ...risk,
          drivers: [{ ...risk.drivers[1]!, relationship: null, licenceYears: 1 }],
        },
      },
    });
    const drivers = page.getByRole("region", { name: "Drivers" });
    await expect
      .element(drivers.getByText("Named driver · 44 · 1 year’s licence · No claims"))
      .toBeVisible();
  });

  it("home shows the property; business shows the business", async () => {
    await show({ referral: homeBundleView });
    const home = page.getByRole("region", { name: "The home" });
    await expect.element(home.getByText("5-bed detached · GU4")).toBeVisible();
    await expect.element(home.getByText("£1,400,000")).toBeVisible();
    await show({ referral: businessView });
    const business = page.getByRole("region", { name: "The business" });
    await expect.element(business.getByText("Florist")).toBeVisible();
    await expect.element(business.getByText("14")).toBeVisible();
  });

  it("a bundle item shows the sibling card and its line", async () => {
    await show({ referral: homeBundleView });
    const bundle = page.getByRole("region", { name: "Bundle" });
    await expect
      .element(bundle.getByRole("link", { name: "Car · Range Rover Sport · GU71 RRS" }))
      .toHaveAttribute("href", "/staff/referrals/KRB-Q-10433/car");
    await expect.element(bundle.getByText("Waiting", { exact: true })).toBeVisible();
    await expect
      .element(
        bundle.getByText(
          "The customer hears once both items are decided. If one is declined, the bundle discount goes.",
        ),
      )
      .toBeVisible();
  });

  it("approved shows the loading line and no actions", async () => {
    await show({ referral: approvedView });
    await expect.element(page.getByText("Approved +15%")).toBeVisible();
    await expect.element(page.getByText("Underwriter loading +15%")).toBeVisible();
    await expect.element(actionsBar()).not.toBeInTheDocument();
    await expect.element(page.getByText("Approved by Sam Patel (H-004) · +15%")).toBeVisible();
    await expect.element(page.getByText("Checked the garage and tracker.")).toBeVisible();
  });

  it("declined shows the code as Internal", async () => {
    await show({ referral: declinedView });
    const history = page.getByRole("region", { name: "History" });
    await expect
      .element(history.getByText("Declined by Rosa Alvarez (H-001) · Past claims"))
      .toBeVisible();
    await expect.element(history.getByText("Internal").first()).toBeVisible();
  });
});

describe("the dialogs", () => {
  it("approve dialog previews the new price as the loading changes", async () => {
    const actions = fakeActions();
    await show({ actions });
    await actionsBar().getByRole("button", { name: "Approve" }).click();
    const dialog = page.getByRole("dialog", { name: "Approve KRB-Q-10412 · Car" });
    await expect
      .element(dialog.getByRole("button", { name: "Approve at £2,304.20" }))
      .toBeVisible();
    const loading = dialog.getByRole("textbox", { name: "Loading" });
    await loading.fill("20");
    await expect
      .element(dialog.getByText("New price £2,751.84 a year (was £2,304.20)"))
      .toBeVisible();
    await expect
      .element(dialog.getByRole("button", { name: "Approve at £2,751.84" }))
      .toBeVisible();
    expect(actions.preview).toHaveBeenLastCalledWith({
      quoteItemId: carView.quoteItemId,
      loadingPercent: 20,
    });
    await dialog.getByRole("button", { name: "Approve at £2,751.84" }).click();
    expect(actions.decide).toHaveBeenCalledWith(
      { decision: "approve", quoteItemId: carView.quoteItemId, loadingPercent: 20 },
      expect.any(String),
    );
    await expect.element(page.getByText("KRB-Q-10412 approved at £2,751.84.")).toBeVisible();
  });

  it("loading 101 shows Enter a whole number from 0 to 100", async () => {
    const actions = fakeActions();
    await show({ actions });
    await actionsBar().getByRole("button", { name: "Approve" }).click();
    const dialog = page.getByRole("dialog", { name: "Approve KRB-Q-10412 · Car" });
    await dialog.getByRole("textbox", { name: "Loading" }).fill("101");
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.element(dialog.getByText("Enter a whole number from 0 to 100.")).toBeVisible();
    expect(actions.decide).not.toHaveBeenCalled();
  });

  it("decline dialog preselects the item's code and shows the customer's line", async () => {
    const actions = fakeActions();
    await show({ actions });
    await actionsBar().getByRole("button", { name: "Decline" }).click();
    const dialog = page.getByRole("dialog", { name: "Decline KRB-Q-10412 · Car" });
    const select = dialog.getByRole("combobox", { name: "Reason" });
    await expect.element(select).toHaveValue("high_insurance_group");
    await expect
      .element(
        dialog.getByText(
          "The customer sees: “The car’s insurance group is above what we can cover online.”",
        ),
      )
      .toBeVisible();
    await select.selectOptions("high_vehicle_value");
    await expect
      .element(
        dialog.getByText("The customer sees: “The car’s value is above what we can cover online.”"),
      )
      .toBeVisible();
    await dialog.getByRole("button", { name: "Decline quote" }).click();
    expect(actions.decide).toHaveBeenCalledWith(
      { decision: "decline", quoteItemId: carView.quoteItemId, reasonCode: "high_vehicle_value" },
      expect.any(String),
    );
    await expect.element(page.getByText("KRB-Q-10412 declined.")).toBeVisible();
  });

  it("the reason list is only the product's own reasons, its rule first (preview check)", async () => {
    await show({ referral: homeBundleView });
    await actionsBar().getByRole("button", { name: "Decline" }).click();
    const select = page.getByRole("dialog").getByRole("combobox", { name: "Reason" });
    const labels = [...select.element().querySelectorAll("option")].map((o) => o.textContent);
    expect(labels).toEqual([
      "High rebuild cost",
      "High contents value",
      "Old property",
      "Past claims",
      "Rebuild cost too high",
      "Premium above maximum",
    ]);
  });

  it("the price card shows the saving, and its total is the one the decision writes (preview check)", async () => {
    await show({
      referral: {
        ...carView,
        price: {
          ...carView.price!,
          savingPence: 15_680,
          savingLabel: "Multi-policy saving",
          iptPence: 21_638,
          totalPence: 212_858,
        },
      },
    });
    const price = page.getByRole("region", { name: "The price" });
    await expect.element(price.getByText("Multi-policy saving")).toBeVisible();
    await expect.element(price.getByText("−£156.80")).toBeVisible();
    await expect.element(price.getByText("£2,128.58")).toBeVisible();
  });

  it("REFERRAL_DECIDED shows the reload alert", async () => {
    const onChanged = vi.fn();
    const decide = vi.fn<ReferralActions["decide"]>(() =>
      Promise.resolve({
        ok: false,
        error: { code: "VALIDATION", message: REFERRAL_DECIDED, fields: {} },
      }),
    );
    await show({ actions: fakeActions({ decide }), onChanged });
    await actionsBar().getByRole("button", { name: "Decline" }).click();
    await page.getByRole("button", { name: "Decline quote" }).click();
    await expect.element(page.getByText(REFERRAL_DECIDED)).toBeVisible();
    await page.getByRole("button", { name: "Reload" }).click();
    expect(onChanged).toHaveBeenCalled();
  });

  it("a failed preview keeps the dialog open and says so", async () => {
    const preview = vi.fn<ReferralActions["preview"]>(() => Promise.reject(new Error("offline")));
    await show({ actions: fakeActions({ preview }) });
    await actionsBar().getByRole("button", { name: "Approve" }).click();
    const dialog = page.getByRole("dialog", { name: "Approve KRB-Q-10412 · Car" });
    await dialog.getByRole("textbox", { name: "Loading" }).fill("5");
    await expect
      .element(dialog.getByText("We couldn’t price that loading. Try again."))
      .toBeVisible();
    await expect
      .element(dialog.getByRole("button", { name: "Approve", exact: true }))
      .toBeDisabled();
    await expect.element(page.getByText(REFERRAL_DECIDED)).not.toBeInTheDocument();
  });

  it("invalid loading shows a bare Approve, and 0% asks the preview too", async () => {
    const actions = fakeActions();
    await show({ actions });
    await actionsBar().getByRole("button", { name: "Approve" }).click();
    const dialog = page.getByRole("dialog", { name: "Approve KRB-Q-10412 · Car" });
    await expect
      .poll(() => actions.preview)
      .toHaveBeenCalledWith({
        quoteItemId: carView.quoteItemId,
        loadingPercent: 0,
      });
    await dialog.getByRole("textbox", { name: "Loading" }).fill("abc");
    await expect
      .element(dialog.getByRole("button", { name: "Approve", exact: true }))
      .toBeVisible();
  });

  it("not fresh opens Confirm it's you", async () => {
    const decide = vi.fn<ReferralActions["decide"]>(() =>
      Promise.resolve({ ok: false, error: { code: "VALIDATION", message: NOT_FRESH, fields: {} } }),
    );
    await show({ actions: fakeActions({ decide }) });
    await actionsBar().getByRole("button", { name: "Approve" }).click();
    await page.getByRole("button", { name: /^Approve at/ }).click();
    await expect.element(page.getByRole("dialog", { name: "Confirm it's you" })).toBeVisible();
    expect(decide).toHaveBeenCalledOnce();
  });

  it("Escape closes a dialog", async () => {
    await show();
    await actionsBar().getByRole("button", { name: "Decline" }).click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});
