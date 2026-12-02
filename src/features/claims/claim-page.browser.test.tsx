import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { ClaimPage } from "./ClaimPage";
import { claimPage } from "./claim-page.fixtures";
import type { SubmittedStatus } from "./status-labels";

// The claim page's read-only sections (6.6, decisions 3–7 and 12; Figma 304:4975–304:5035, 306:6586)

const now = new Date("2026-10-10T12:00:00Z");

async function show(status: SubmittedStatus, over = {}) {
  const markSeen = vi.fn().mockResolvedValue(undefined);
  await renderWithRouter(
    <ClaimPage claim={claimPage(status, over)} now={now} markSeen={markSeen} />,
    "/account/claims/KRB-C-20931",
  );
  return { markSeen };
}

const progress = () => page.getByRole("region", { name: "Claim progress" });

describe("ClaimPage", () => {
  it("the tracker renders events in order with the right labels", async () => {
    await show("settled");
    const steps = progress().getByRole("listitem");
    expect(steps.elements().map((li) => li.querySelector("strong")?.textContent)).toEqual([
      "Claim received",
      "Being assessed",
      "Decision",
      "Paid",
    ]);
    await expect.element(steps.nth(0).getByText("24 Sep 2026 at 17:58")).toBeVisible();
    await expect.element(steps.nth(1).getByText("25 Sep 2026 at 09:12")).toBeVisible();
    await expect.element(steps.nth(2).getByText("Approved")).toBeVisible();
    await expect.element(steps.nth(3).getByText("9 Oct 2026 at 09:05")).toBeVisible();
    // A screen reader hears which stages are done, not just the ticks
    expect(progress().getByText("Completed", { exact: true }).elements()).toHaveLength(4);
  });

  it("tells a screen reader a stage is still to come", async () => {
    await show("received");
    expect(progress().getByText("Not reached yet", { exact: true }).elements()).toHaveLength(3);
    // Received is the current stage, shown with when it happened (Figma 304:4983)
    const current = progress().getByRole("listitem").nth(0);
    await expect.element(current).toHaveAttribute("aria-current", "step");
    await expect.element(current.getByText("24 Sep 2026 at 17:58")).toBeVisible();
  });

  it.each([
    [
      "received",
      "We’ve received your claim",
      "Received",
      "An assessor normally picks it up within 1–2 working days.",
    ],
    [
      "assessing",
      "Your claim is being assessed",
      "Being assessed",
      "Priya Shah is reviewing it. We’ll message you if we need anything.",
    ],
    [
      "approved",
      "Your claim is approved",
      "Approved",
      "Your payout of £1,490.00 is scheduled for 10 Oct 2026.",
    ],
    [
      "declined",
      "We can’t pay this claim",
      "Declined",
      "The damage happened before your cover started.",
    ],
    ["settled", "Your claim is complete", "Paid", "We paid £1,490.00 on 9 Oct 2026."],
  ] as const)(
    "%s: title, badge and the line under the tracker",
    async (status, title, badge, line) => {
      await show(status);
      await expect.element(page.getByRole("heading", { level: 1 })).toHaveTextContent(title);
      await expect.element(page.getByText("Claim KRB-C-20931")).toBeVisible();
      await expect.element(page.getByText("KR24 BXL · Volkswagen Golf")).toBeVisible();
      await expect.element(page.getByText("Last updated 25 Sep 2026 at 09:12")).toBeVisible();
      await expect.element(page.getByText(badge, { exact: true }).first()).toBeVisible();
      await expect.element(progress().getByText(line)).toBeVisible();
    },
  );

  it("declined stops at Decision and asks them to reply if they disagree", async () => {
    await show("declined");
    expect(progress().getByRole("listitem").elements()).toHaveLength(3);
    await expect
      .element(progress().getByText("If you disagree, reply below and we’ll look again."))
      .toBeVisible();
  });

  it("shows the settlement card only with a settlement, with Expected by or Paid on", async () => {
    await show("assessing");
    await expect.element(page.getByRole("region", { name: "Settlement" })).not.toBeInTheDocument();

    await show("approved");
    const card = page.getByRole("region", { name: "Settlement" }).last();
    await expect.element(card.getByText("£1,840.00")).toBeVisible();
    await expect.element(card.getByText("−£350.00")).toBeVisible();
    await expect.element(card.getByText("£1,490.00")).toBeVisible();
    await expect.element(card.getByText("Paid to J Carter ····4821")).toBeVisible();
    await expect.element(card.getByText("Expected by 10 Oct 2026")).toBeVisible();
    await expect
      .element(card.getByText("Your excess is taken off the approved amount."))
      .toBeVisible();
  });

  it("a paid settlement says Paid on", async () => {
    await show("settled");
    await expect
      .element(page.getByRole("region", { name: "Settlement" }).getByText("Paid on 9 Oct 2026"))
      .toBeVisible();
  });

  it("activity shows 5 lines, then all after Show all activity", async () => {
    await show("settled", {
      messages: [],
    });
    const activity = page.getByRole("region", { name: "Activity" });
    expect(activity.getByRole("listitem").elements()).toHaveLength(5);
    await expect.element(activity.getByText("Payout paid")).toBeVisible();
    await userEvent.click(activity.getByRole("button", { name: "Show all activity" }));
    expect(activity.getByRole("listitem").elements()).toHaveLength(6);
    await expect.element(activity.getByText("Claim submitted")).toBeVisible();
  });

  it("groups the same day's added files in activity", async () => {
    await show("assessing", { messages: [] });
    await expect
      .element(page.getByRole("region", { name: "Activity" }).getByText("You added 2 photos"))
      .toBeVisible();
  });

  it("details are collapsed, and Show details reveals the declared fields with the other party", async () => {
    await show("assessing");
    const details = page.getByRole("region", { name: "Your claim details" });
    await expect
      .element(details.getByText("To change these, send a message to your handler."))
      .toBeVisible();
    await expect.element(details.getByText("Tesco car park, LS6")).not.toBeVisible();
    // The toggle always points at its panel, hidden or not
    const toggle = details.getByRole("button", { name: "Show details" });
    const panelId = toggle.element().getAttribute("aria-controls")!;
    expect(document.getElementById(panelId)).not.toBeNull();
    await userEvent.click(toggle);
    await expect.element(details.getByText("Collision or vehicle damage")).toBeVisible();
    await expect.element(details.getByText("24 Sep 2026 at 17:40")).toBeVisible();
    await expect.element(details.getByText("Tesco car park, LS6")).toBeVisible();
    await expect.element(details.getByText(/Reversing out of a space/)).toBeVisible();
    await expect.element(details.getByText("Rear-ended")).toBeVisible();
    await expect.element(details.getByText("Police notified: No")).toBeVisible();
    await expect.element(details.getByText("Other driver · KX19 ABC")).toBeVisible();
    await expect.element(details.getByText("Your excess: £350")).toBeVisible();
    await expect.element(details.getByRole("button", { name: "Hide details" })).toBeVisible();
  });

  it("home shows the address line and no registration", async () => {
    await show("assessing", {
      product: "home",
      policyLine: "14 Elm Road · Leeds",
      details: {
        ...claimPage("assessing").details,
        incidentType: "escape_of_water",
        chips: {
          otherVehicleInvolved: false,
          rearEnded: false,
          injuries: false,
          someoneElseResponsible: false,
          homeUninhabitable: false,
          emergencyRepairsDone: true,
        },
        thirdParties: [],
      },
    });
    await expect.element(page.getByText("14 Elm Road · Leeds")).toBeVisible();
    const details = page.getByRole("region", { name: "Your claim details" });
    await userEvent.click(details.getByRole("button", { name: "Show details" }));
    await expect.element(details.getByText("Escape of water")).toBeVisible();
    await expect.element(details.getByText(/KX19/)).not.toBeInTheDocument();
  });

  it("marks the claim seen once, up to when its data was read", async () => {
    const { markSeen } = await show("assessing");
    await vi.waitFor(() => expect(markSeen).toHaveBeenCalledTimes(1));
    expect(markSeen).toHaveBeenCalledWith(now);
  });

  it("marks it seen with no staff messages too, for its notifications", async () => {
    const { markSeen } = await show("received");
    await vi.waitFor(() => expect(markSeen).toHaveBeenCalledTimes(1));
    expect(markSeen).toHaveBeenCalledWith(now);
  });
});
