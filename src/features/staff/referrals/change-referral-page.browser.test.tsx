import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { ChangeReferralPage, type ChangeReferralActions } from "./ChangeReferralPage";
import { NOW } from "./referrals.fixtures";
import type { ChangePrice, ChangeReferralView } from "./types";

// A referred policy change in the staff console (6.11b, decisions 7 to 9; frames 386:20599 to
// 386:21879)

const price = (over: Partial<ChangePrice> = {}): ChangePrice => ({
  nowPence: 74_180,
  afterPence: 209_700,
  diffPence: 135_520,
  settlement: "charge",
  amountPence: 74_258,
  priceLine: "You'll pay £742.58 now for the rest of the year",
  ratingVersion: "car v1",
  daysLeft: 200,
  termDays: 365,
  ...over,
});

const view = (over: Partial<ChangeReferralView> = {}): ChangeReferralView => ({
  changeId: "0190f3a2-6c1e-7b1a-9d2e-4f5a6b7c8d01",
  policyReference: "KRB-204518",
  product: "car",
  status: "referred",
  summary: "Replace car with Mercedes-AMG A 45 S",
  reasonCode: "high_insurance_group",
  staffReason: "Insurance group 47, at or above the referral line of 45",
  sentAt: new Date("2026-12-07T08:02:00Z"),
  confirmBy: null,
  customer: { name: "Daniel Okafor", email: "daniel.okafor@example.com", mobile: null },
  change: {
    now: ["Ford Focus · AB19 FCS · Group 18 · Value £11,500"],
    asked: ["Mercedes-AMG A 45 S · MA22 AMG · 2022 · Group 47 · Value £54,000"],
  },
  policy: {
    coverLevel: "comprehensive",
    paymentPlan: "annual",
    startsOn: "2026-06-18",
    endsOn: "2027-06-17",
    lines: ["Main driver · Daniel Okafor"],
    loadingPercent: null,
    approvals: [],
  },
  price: price(),
  approvedLoading: null,
  canApprove: true,
  history: [
    {
      outcome: "referred",
      reasonCode: "high_insurance_group",
      loadingPercent: null,
      by: "rater",
      note: null,
      at: new Date("2026-12-07T08:02:00Z"),
    },
  ],
  ...over,
});

function actions(over: Partial<ChangeReferralActions> = {}): ChangeReferralActions {
  return {
    preview: vi.fn(async ({ loadingPercent }) =>
      price(
        loadingPercent === 20
          ? { afterPence: 251_140, amountPence: 96_964, diffPence: 176_960 }
          : {},
      ),
    ),
    decide: vi.fn(async (input) => ({
      ok: true as const,
      data: {
        changeId: input.changeId,
        outcome: input.decision === "approve" ? ("approved" as const) : ("declined" as const),
      },
    })),
    ...over,
  };
}

async function show(v: ChangeReferralView = view(), a: ChangeReferralActions = actions()) {
  await page.viewport(1440, 900);
  return renderWithRouter(
    <ChangeReferralPage view={v} actions={a} now={NOW} onChanged={() => undefined} />,
    `/staff/referrals/change/${v.changeId}`,
  );
}

describe("the change page", () => {
  it("shows the change beside the policy, the price today and the history", async () => {
    await show();
    await expect
      .element(page.getByRole("heading", { name: "KRB-204518 · Policy change" }))
      .toBeVisible();
    await expect
      .element(page.getByText("Insurance group 47, at or above the referral line of 45"))
      .toBeVisible();
    await expect
      .element(page.getByText("Mercedes-AMG A 45 S · MA22 AMG · 2022 · Group 47 · Value £54,000"))
      .toBeVisible();
    await expect.element(page.getByText("No loading on this policy")).toBeVisible();
    await expect
      .element(page.getByText("Customer pays £742.58 today for the rest of the year"))
      .toBeVisible();
    await expect.element(page.getByText(/200 of 365 days\) · Rating version car v1/)).toBeVisible();
  });

  it("the approve dialog previews today's payment with the loading, and approves", async () => {
    const a = actions();
    await show(view(), a);
    await userEvent.click(page.getByRole("button", { name: "Approve" }));
    const dialog = page.getByRole("dialog");
    await userEvent.fill(dialog.getByRole("textbox", { name: "Loading" }), "20");
    await expect
      .element(dialog.getByText("Customer pays £969.64 today for the rest of the year"))
      .toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Approve at +20%" }));
    expect(a.decide).toHaveBeenCalledWith(
      { decision: "approve", changeId: view().changeId, loadingPercent: 20 },
      expect.any(String),
    );
    await expect.element(page.getByText("KRB-204518 change approved.")).toBeVisible();
  });

  it("a car the rates can't price can only be declined", async () => {
    await show(view({ reasonCode: "vehicle_not_rated", canApprove: false, price: null }));
    await expect.element(page.getByRole("button", { name: "Approve" })).toBeDisabled();
    await expect
      .element(page.getByText("This car can’t be priced on the policy’s rates"))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Decline" })).toBeEnabled();
  });

  it("says when the change is no longer waiting", async () => {
    const a = actions({
      decide: vi.fn(async (input) => ({
        ok: true as const,
        data: { changeId: input.changeId, outcome: "withdrawn" as const },
      })),
    });
    await show(view(), a);
    await userEvent.click(page.getByRole("button", { name: "Decline" }));
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Decline change" }));
    await expect
      .element(
        page.getByText("This change is no longer waiting. The customer changed their policy."),
      )
      .toBeVisible();
  });

  it("an approved change shows the loading and the day to confirm by, with no actions", async () => {
    await show(
      view({
        status: "approved",
        approvedLoading: 20,
        confirmBy: "2027-01-07",
        price: price({ afterPence: 251_140 }),
      }),
    );
    await expect.element(page.getByText("Approved +20% · waiting for the customer")).toBeVisible();
    await expect.element(page.getByText("Confirm by 7 Jan 2027")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});
