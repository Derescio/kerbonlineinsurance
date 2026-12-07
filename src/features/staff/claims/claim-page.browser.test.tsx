import { act, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { NOT_FRESH } from "../types";
import { assessingClaim, fakeActions, NOW } from "./claims-console.fixtures";
import { StaffClaimPage, type StaffClaimPageProps } from "./StaffClaimPage";
import { CLAIM_CHANGED, type ClaimActions, type StaffClaimView } from "./types";

// The staff claim page (6.10, decisions 8–20; frames 367:17138 to 367:23718)

const onChanged = vi.fn();
beforeEach(() => {
  onChanged.mockReset();
  sessionStorage.clear();
});

async function show(
  claim: Partial<StaffClaimView> = {},
  over: Partial<StaffClaimPageProps> = {},
  width = 1440,
) {
  await page.viewport(width, 900);
  return renderWithRouter(
    <StaffClaimPage
      claim={{ ...assessingClaim, ...claim }}
      canAssign={false}
      actions={fakeActions()}
      now={NOW}
      onChanged={onChanged}
      {...over}
    />,
    "/staff/claims/KRB-C-00042",
  );
}

const header = () => page.getByRole("region", { name: "Claim actions" });
const button = (name: string) => page.getByRole("button", { name, exact: true });

describe("actions follow the status and the role", () => {
  it("received unassigned shows only Assign to me with its line", async () => {
    await show({ status: "received", handler: null, isMine: false, moves: ["assess"] });
    await expect.element(header().getByRole("button", { name: "Assign to me" })).toBeVisible();
    await expect.element(page.getByText("Picking it up moves it to Being assessed.")).toBeVisible();
    expect(header().getByRole("button").elements()).toHaveLength(1);
  });

  it("assessing shows Approve and Decline for the holder, and no Reassign", async () => {
    await show();
    await expect.element(header().getByRole("button", { name: "Approve" })).toBeVisible();
    await expect.element(header().getByRole("button", { name: "Decline" })).toBeVisible();
    await expect.element(button("Reassign")).not.toBeInTheDocument();
  });

  it("an admin sees Reassign", async () => {
    await show({ isMine: false }, { canAssign: true });
    await expect.element(button("Reassign")).toBeVisible();
  });

  it("someone else's claim offers a handler no decisions", async () => {
    await show({ isMine: false });
    await expect.element(header().getByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("approved shows Record settlement", async () => {
    await show({ status: "approved", moves: [] });
    await expect.element(header().getByRole("button", { name: "Record settlement" })).toBeVisible();
    await expect.element(page.getByText("No settlement yet.", { exact: false })).toBeVisible();
  });

  it("with a settlement, the card shows Edit settlement and the header Mark as paid", async () => {
    await show({
      status: "approved",
      moves: ["settle"],
      settlement: {
        approvedPence: 184_000,
        excessPence: 25_000,
        payoutPence: 159_000,
        payeeName: "Grace Lee",
        accountLast4: "4821",
        status: "scheduled",
        expectedOn: "2026-12-10",
        paidAt: null,
        recordedBy: { name: "Sam Patel", code: "H-004" },
        recordedAt: new Date("2026-12-05T10:00:00Z"),
      },
    });
    const card = page.getByRole("region", { name: "Settlement" });
    await expect.element(card.getByText("£1,590.00")).toBeVisible();
    await expect.element(card.getByText("To Grace Lee, account ending 4821")).toBeVisible();
    await expect.element(card.getByText("Expected 10 Dec 2026")).toBeVisible();
    await expect.element(card.getByRole("button", { name: "Edit settlement" })).toBeVisible();
    await expect.element(header().getByRole("button", { name: "Mark as paid" })).toBeVisible();
  });

  it("paid shows the paid line and no actions", async () => {
    await show({
      status: "settled",
      moves: [],
      settlement: {
        approvedPence: 184_000,
        excessPence: 25_000,
        payoutPence: 159_000,
        payeeName: "Grace Lee",
        accountLast4: "4821",
        status: "paid",
        expectedOn: "2026-12-10",
        paidAt: new Date("2026-12-09T15:12:00Z"),
        recordedBy: { name: "Sam Patel", code: "H-004" },
        recordedAt: new Date("2026-12-05T10:00:00Z"),
      },
    });
    await expect.element(page.getByText("Paid 9 Dec 2026, 15:12")).toBeVisible();
    expect(header().getByRole("button").elements()).toHaveLength(0);
  });

  it("declined shows the reason chip as Internal and Reopen", async () => {
    await show({
      status: "declined",
      moves: ["reopen"],
      timeline: [
        {
          kind: "event",
          id: "e9",
          type: "status_changed",
          visibility: "customer",
          fromStatus: "assessing",
          toStatus: "declined",
          note: "The repair is less than your excess.",
          reason: "below_excess",
          by: { name: "Sam Patel", code: "H-004" },
          at: new Date("2026-12-02T10:15:00Z"),
        },
      ],
    });
    await expect.element(page.getByText("Below the excess")).toBeVisible();
    await expect.element(page.getByText("The repair is less than your excess.")).toBeVisible();
    await expect.element(header().getByRole("button", { name: "Reopen" })).toBeVisible();
  });
});

describe("the page", () => {
  it("internal timeline items carry Internal and the lock", async () => {
    await show();
    const note = page.getByRole("listitem").filter({ hasText: "waiting on liability" });
    await expect.element(note.getByText("Internal · Sam Patel (H-004)")).toBeVisible();
  });

  it("a customer message body with <b> shows as text", async () => {
    await show();
    await expect
      .element(page.getByText("Hi, the garage can take the car on <b>Monday</b>. Is that ok?"))
      .toBeVisible();
  });

  it("shows the customer, the policy's excess and the files", async () => {
    await show();
    await expect.element(page.getByText("daniel.hughes@example.com")).toBeVisible();
    await expect.element(page.getByText("Excess £350.00")).toBeVisible();
    await expect.element(page.getByText("Added 4 Dec")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Open document 1 (PDF)" })).toBeVisible();
  });

  it("composer tabs switch the button and hint", async () => {
    await show();
    await expect.element(button("Send reply")).toBeVisible();
    await expect
      .element(page.getByText("Daniel sees this in their claim and gets a notification."))
      .toBeVisible();
    await page.getByRole("button", { name: "Internal note" }).click();
    await expect.element(button("Add note")).toBeVisible();
    await expect.element(page.getByText("Only staff see this.")).toBeVisible();
  });

  it("toasts: Reply sent.", async () => {
    await show();
    await page.getByRole("textbox", { name: "Reply to Daniel" }).fill("Monday is fine.");
    await button("Send reply").click();
    await expect.element(page.getByText("Reply sent.")).toBeVisible();
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("dialogs", () => {
  it("decline dialog errors: Choose a reason, Write at least 10 characters", async () => {
    await show();
    await header().getByRole("button", { name: "Decline" }).click();
    const dialog = page.getByRole("dialog", { name: "Decline KRB-C-00042" });
    await dialog.getByRole("textbox").fill("Too short");
    await dialog.getByRole("button", { name: "Decline claim" }).click();
    await expect.element(dialog.getByText("Choose a reason.")).toBeVisible();
    await expect.element(dialog.getByText("Write at least 10 characters.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("settlement dialog parses money and never shows a negative payout", async () => {
    await show({ status: "approved", moves: [] });
    await header().getByRole("button", { name: "Record settlement" }).click();
    const dialog = page.getByRole("dialog", { name: "Record settlement" });
    await expect.element(dialog.getByRole("textbox", { name: "Excess" })).toHaveValue("350.00");
    await expect
      .element(dialog.getByRole("textbox", { name: "Payee name" }))
      .toHaveValue("Daniel Hughes");
    await expect.element(dialog.getByLabelText("Expected payment date")).toHaveValue("2026-12-09");
    // The payout goes to a bank account, never the card on file
    await expect
      .element(dialog.getByRole("textbox", { name: "Bank account ending", exact: true }))
      .toBeVisible();
    await expect
      .element(dialog.getByText("Last 4 digits of the bank account the payout goes to"))
      .toBeVisible();
    await dialog.getByRole("textbox", { name: "Approved amount" }).fill("1,840.00");
    await dialog.getByRole("textbox", { name: "Excess" }).fill("250");
    await expect.element(dialog.getByText("Payout £1,590.00")).toBeVisible();
    await dialog.getByRole("textbox", { name: "Approved amount" }).fill("100");
    await dialog.getByRole("textbox", { name: "Excess" }).fill("2000");
    await expect.element(dialog.getByText("Payout £0.00")).toBeVisible();
    await expect
      .element(dialog.getByText("The excess is more than the approved amount, so nothing is paid."))
      .toBeVisible();
  });

  it("CLAIM_CHANGED shows the reload alert", async () => {
    const actions = fakeActions({
      move: () =>
        Promise.resolve({
          ok: false,
          error: { code: "VALIDATION", message: CLAIM_CHANGED, fields: {} },
        }),
    });
    await show({}, { actions });
    await header().getByRole("button", { name: "Approve" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
    await expect.element(page.getByText(CLAIM_CHANGED)).toBeVisible();
    await page.getByRole("button", { name: "Reload" }).click();
    expect(onChanged).toHaveBeenCalled();
  });

  it("not fresh opens Confirm it's you", async () => {
    const markPaid = vi.fn<ClaimActions["markPaid"]>(() =>
      Promise.resolve({ ok: false, error: { code: "VALIDATION", message: NOT_FRESH, fields: {} } }),
    );
    await show(
      {
        status: "approved",
        moves: ["settle"],
        settlement: {
          approvedPence: 184_000,
          excessPence: 25_000,
          payoutPence: 159_000,
          payeeName: "Grace Lee",
          accountLast4: "4821",
          status: "scheduled",
          expectedOn: "2026-12-10",
          paidAt: null,
          recordedBy: null,
          recordedAt: new Date("2026-12-05T10:00:00Z"),
        },
      },
      { actions: fakeActions({ markPaid }) },
    );
    await header().getByRole("button", { name: "Mark as paid" }).click();
    await page
      .getByRole("dialog", { name: "Mark £1,590.00 to Grace Lee as paid?" })
      .getByRole("button", { name: "Mark as paid" })
      .click();
    await expect.element(page.getByRole("dialog", { name: "Confirm it's you" })).toBeVisible();
    expect(markPaid).toHaveBeenCalledOnce();
  });

  it("reassign lists the handlers for an admin", async () => {
    await show({ isMine: false }, { canAssign: true, actions: fakeActions() });
    await button("Reassign").click();
    const dialog = page.getByRole("dialog", { name: "Reassign KRB-C-00042" });
    await expect.element(dialog.getByRole("radio", { name: /Lee Wong \(H-007\)/ })).toBeVisible();
    await expect
      .element(dialog.getByRole("radio", { name: "Unassigned (back to the queue)" }))
      .toBeVisible();
  });
});

describe("final review fixes", () => {
  it("a dialog keeps the version it opened on when the page refreshes underneath it", async () => {
    const move = vi.fn<ClaimActions["move"]>(() =>
      Promise.resolve({ ok: true, data: { claimId: "c42", status: "approved", version: 9 } }),
    );
    let refresh!: () => void;
    function Harness() {
      const [claim, setClaim] = useState(assessingClaim);
      refresh = () => setClaim({ ...assessingClaim, version: 8 });
      return (
        <StaffClaimPage
          claim={claim}
          canAssign={false}
          actions={fakeActions({ move })}
          now={NOW}
          onChanged={onChanged}
        />
      );
    }
    await renderWithRouter(<Harness />, "/staff/claims/KRB-C-00042");
    await header().getByRole("button", { name: "Approve" }).click();
    // The 30-second refresh brings a newer version while the dialog is open
    await act(() => refresh());
    await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
    await vi.waitFor(() => expect(move).toHaveBeenCalled());
    expect(move.mock.calls[0]![0]).toMatchObject({ version: 3 });
  });

  it("the composer's choice is a pair of pressed buttons", async () => {
    await show();
    await expect
      .element(page.getByRole("button", { name: "Reply to customer" }))
      .toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Internal note" }).click();
    await expect
      .element(page.getByRole("button", { name: "Internal note" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("focus moves to the claim's heading after a decision", async () => {
    await show();
    await header().getByRole("button", { name: "Approve" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "KRB-C-00042" }))
      .toHaveFocus();
  });

  it("opens a file's tab inside the click, before the link arrives", async () => {
    const tab = { location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    let resolve!: (v: { url: string }) => void;
    const fileUrl = () => new Promise<{ url: string }>((r) => (resolve = r));
    await show({}, { actions: fakeActions({ fileUrl }) });
    await page.getByRole("button", { name: "Open photo 1" }).click();
    expect(open).toHaveBeenCalledOnce();
    resolve({ url: "https://example.com/p.webp" });
    await vi.waitFor(() => expect(tab.location.href).toBe("https://example.com/p.webp"));
    open.mockRestore();
  });
});
