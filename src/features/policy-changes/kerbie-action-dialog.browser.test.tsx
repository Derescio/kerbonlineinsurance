import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { CARD_COPY } from "#/features/kerbie/ConfirmCard";
import type { ActionResult } from "#/features/kerbie/display";
import { renderWithRouter } from "#/test/router";

import { KerbieActionDialog } from "./KerbieActionDialog";

// Paying for a change Kerbie proposed, on the policy page (7.5, decision 10). Stripe's form is a
// stand-in, and the server calls are the dialog's props.

vi.mock("#/features/quote/StripeCheckout", () => ({
  StripeCheckout: ({ clientSecret }: { clientSecret: string }) => (
    <p>Stripe form for {clientSecret}</p>
  ),
}));

const ACTION = "0193f000-0000-7000-8000-000000000001";
const answer = (data: ActionResult) => async (_actionId: string, _key: string) => ({
  ok: true as const,
  data,
});

describe("KerbieActionDialog", () => {
  it("confirms the action once and shows Stripe's form; closing drops the change", async () => {
    const decide = vi.fn(
      answer({ result: "pay", clientSecret: "cs_test_secret", changeId: "ch1" }),
    );
    const abandon = vi.fn(async () => undefined);
    const onClose = vi.fn();
    await renderWithRouter(
      <KerbieActionDialog actionId={ACTION} onClose={onClose} decide={decide} abandon={abandon} />,
    );
    await expect.element(page.getByText("Stripe form for cs_test_secret")).toBeVisible();
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0]![0]).toBe(ACTION);
    await page.getByRole("button", { name: "Close" }).click();
    expect(abandon).toHaveBeenCalledWith("ch1");
    expect(onClose).toHaveBeenCalled();
  });

  it("drops a top-up whose answer comes after the customer closed the dialog", async () => {
    let resolve!: (value: { ok: true; data: ActionResult }) => void;
    const decide = vi.fn(
      (_id: string, _key: string) =>
        new Promise<{ ok: true; data: ActionResult }>((r) => (resolve = r)),
    );
    const abandon = vi.fn(async () => undefined);
    const onClose = vi.fn();
    await renderWithRouter(
      <KerbieActionDialog actionId={ACTION} onClose={onClose} decide={decide} abandon={abandon} />,
    );
    await page.getByRole("button", { name: "Close" }).click();
    resolve({ ok: true, data: { result: "pay", clientSecret: "cs_late", changeId: "ch2" } });
    await vi.waitFor(() => expect(abandon).toHaveBeenCalledWith("ch2"));
  });

  it("says a change already made has been made", async () => {
    await renderWithRouter(
      <KerbieActionDialog
        actionId={ACTION}
        onClose={() => {}}
        decide={answer({ result: "already_done" })}
      />,
    );
    await expect.element(page.getByText(CARD_COPY.alreadyDone)).toBeVisible();
  });

  it("closes without a word when the action isn't this customer's", async () => {
    const onClose = vi.fn();
    await renderWithRouter(
      <KerbieActionDialog
        actionId={ACTION}
        onClose={onClose}
        decide={async () => {
          throw new Error("NOT_FOUND");
        }}
      />,
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
