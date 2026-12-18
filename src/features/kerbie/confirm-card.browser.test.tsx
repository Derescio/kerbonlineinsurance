import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "vitest-browser-react";

import { CARD_COPY, ConfirmCard, type ConfirmCardProps } from "./ConfirmCard";
import "./kerbie.css";
import type { ActionCard, ActionDecided, ActionResult } from "./display";

// Kerbie's confirm card (7.5, decisions 9 to 12; Figma frames 21 to 30): what each state says, and
// that one card makes one call however it's tapped.

const CARD: ActionCard = {
  kind: "action",
  actionId: "0193f000-0000-7000-8000-000000000001",
  tool: "addDriver",
  state: "waiting",
  title: "Add a named driver",
  lines: ["Alex Carter", "Born 14 Mar 1996", "Partner", "Full UK licence since 2015"],
  policyLine: "Car policy KRB-482913 · Volkswagen Golf",
  reference: "KRB-482913",
  priceLine: "Your price goes up by £3.20 a month",
  amountPence: null,
};

function show(props: Partial<ConfirmCardProps> = {}) {
  return render(<ConfirmCard card={CARD} onDecided={() => {}} {...props} />);
}

const at = (result: Exclude<ActionResult, { result: "pay" }>): ActionDecided => ({
  ...result,
  at: 1,
});

describe("ConfirmCard", () => {
  it("shows the checked details and price, with Confirm and Cancel", async () => {
    await show();
    await expect.element(page.getByText("Add a named driver")).toBeVisible();
    await expect.element(page.getByText("Car policy KRB-482913 · Volkswagen Golf")).toBeVisible();
    await expect.element(page.getByText("Born 14 Mar 1996")).toBeVisible();
    await expect.element(page.getByText("Your price goes up by £3.20 a month")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Confirm change" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  });

  it("calls once for two quick taps, with one key, and hands the result on", async () => {
    let resolve!: (value: { ok: true; data: ActionResult }) => void;
    const decide = vi.fn(() => new Promise<{ ok: true; data: ActionResult }>((r) => (resolve = r)));
    const onDecided = vi.fn();
    await show({ decide, onDecided });
    const confirm = page.getByRole("button", { name: "Confirm change" });
    await confirm.click();
    await expect.element(page.getByText(CARD_COPY.confirming)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeDisabled();
    // While it's confirming, the same button (now "Confirming…") does nothing
    (
      page.getByRole("button", { name: CARD_COPY.confirming }).element() as HTMLButtonElement
    ).click();
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0]).toEqual(["confirm", expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    resolve({
      ok: true,
      data: {
        result: "done",
        outcomeLine: "Alex Carter added to your car policy",
        priceLine: null,
      },
    });
    await vi.waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
    expect(onDecided.mock.calls[0]![0]).toMatchObject({ result: "done" });
  });

  it("keeps the same key when a failed tap is tried again", async () => {
    const decide = vi
      .fn<NonNullable<ConfirmCardProps["decide"]>>()
      .mockResolvedValueOnce({ ok: false, error: { message: "x" } })
      .mockResolvedValueOnce({ ok: true, data: { result: "cancelled" } });
    await show({ decide });
    await page.getByRole("button", { name: "Confirm change" }).click();
    await expect.element(page.getByText(CARD_COPY.failed)).toBeVisible();
    await page.getByRole("button", { name: "Confirm change" }).click();
    await vi.waitFor(() => expect(decide).toHaveBeenCalledTimes(2));
    expect(decide.mock.calls[1]![1]).toBe(decide.mock.calls[0]![1]);
  });

  it("says it's waiting for payment when a confirm comes back needing one", async () => {
    const onDecided = vi.fn();
    await show({
      decide: async () => ({
        ok: true,
        data: { result: "pay", clientSecret: "cs_secret", changeId: "ch1" },
      }),
      onDecided,
    });
    await page.getByRole("button", { name: "Confirm change" }).click();
    await vi.waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
    expect(onDecided.mock.calls[0]![0]).toMatchObject({ result: "awaiting_payment" });
    expect(page.getByText(CARD_COPY.failed).elements()).toHaveLength(0);
  });

  it("links to the policy page with the action for a top-up, and calls nothing", async () => {
    const decide = vi.fn();
    await show({ card: { ...CARD, state: "needs_payment", amountPence: 4_260 }, decide });
    await expect.element(page.getByText(/This change costs/)).toBeVisible();
    await expect.element(page.getByText("£42.60")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Continue to payment" }))
      .toHaveAttribute("href", `/account/policies/KRB-482913?kerbie=${CARD.actionId}`);
    expect(decide).not.toHaveBeenCalled();
  });

  // The panel's link colour outranked the button's, leaving the link green on green
  it("keeps Continue to payment's text the button colour inside the panel", async () => {
    render(
      <div className="kerbie-panel">
        <ConfirmCard
          card={{ ...CARD, state: "needs_payment", amountPence: 4_260 }}
          onDecided={() => {}}
        />
      </div>,
    );
    const link = page.getByRole("link", { name: "Continue to payment" });
    await expect.element(link).toBeVisible();
    const style = getComputedStyle(link.element());
    expect(style.color).not.toBe(style.backgroundColor);
    expect(style.color).toBe("rgb(255, 255, 255)");
  });

  it("offers Send for review for a change our team checks", async () => {
    await show({ card: { ...CARD, state: "review", priceLine: null } });
    await expect.element(page.getByText(CARD_COPY.review)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Send for review" })).toBeVisible();
  });

  it.each([
    [
      at({
        result: "done",
        outcomeLine: "Alex Carter added to your car policy",
        priceLine: "Your price is now £45.50 a month.",
      }),
      "Alex Carter added to your car policy",
    ],
    [at({ result: "already_done" }), CARD_COPY.alreadyDone],
    [at({ result: "awaiting_payment" }), CARD_COPY.awaitingPayment],
    [at({ result: "not_made" }), CARD_COPY.notMade],
    [at({ result: "cancelled" }), CARD_COPY.cancelled],
    [at({ result: "expired" }), CARD_COPY.expired],
    [
      at({
        result: "refused",
        message: "The price has changed",
        priceLine: "Your price goes up by £4.10 a month",
      }),
      CARD_COPY.couldnt,
    ],
    [at({ result: "sent" }), CARD_COPY.sent],
  ])("shows %o without buttons", async (decided, line) => {
    await show({ decided });
    await expect.element(page.getByText(line)).toBeVisible();
    expect(page.getByRole("button", { name: "Confirm change" }).elements()).toHaveLength(0);
  });

  it("links the policy page from Done", async () => {
    await show({
      decided: at({
        result: "done",
        outcomeLine: "Alex Carter added to your car policy",
        priceLine: null,
      }),
    });
    await expect
      .element(page.getByRole("link", { name: /See your drivers/ }))
      .toHaveAttribute("href", "/account/policies/KRB-482913");
  });

  it("gives the reason and Contact us when it couldn't be made", async () => {
    await show({
      decided: at({
        result: "refused",
        message: "The price has changed",
        priceLine: "Your price goes up by £4.10 a month",
      }),
    });
    await expect.element(page.getByText("The price has changed")).toBeVisible();
    await expect.element(page.getByRole("link", { name: "Contact us" })).toBeVisible();
  });
});
