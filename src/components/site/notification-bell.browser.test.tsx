import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "vitest-browser-react";

import { NotificationBell } from "./NotificationBell";
import { NOTIFICATIONS_CHANGED } from "./notification-events";

// The bell (6.6, decision 14; Figma 304:5039–304:5500): an unread count, and the newest updates in
// a panel that marks them read.

const fns = vi.hoisted(() => ({
  listMyNotificationsFn: vi.fn(),
  markMyNotificationsReadFn: vi.fn(),
}));
vi.mock("#/features/notifications/server", () => fns);
const leave = vi.hoisted(() => ({ leaveTo: vi.fn() }));
vi.mock("#/lib/leave", () => leave);

const note = (n: number, over = {}) => ({
  id: `0190aaaa-0000-7000-8000-00000000000${n}`,
  type: "claim.updated",
  title: `Update ${n}`,
  body: `Body ${n}`,
  linkPath: "/account/claims/KRB-C-20931",
  createdAt: new Date(Date.now() - n * 3_600_000),
  unread: true,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  fns.listMyNotificationsFn.mockResolvedValue([
    note(1, { type: "claim.paid", title: "Your payout was paid" }),
    note(2, { type: "claim.message", title: "You have a new message" }),
    note(30, { unread: false, title: "We’ve received your claim" }),
  ]);
  fns.markMyNotificationsReadFn.mockResolvedValue({ ok: true, data: { marked: 1 } });
});

const bell = (name: RegExp | string = /^Updates/) => page.getByRole("button", { name });

async function show(unread = 3) {
  const loadUnread = vi.fn().mockResolvedValue(unread);
  await render(<NotificationBell initialUnread={unread} loadUnread={loadUnread} />);
  return { loadUnread };
}

describe("NotificationBell", () => {
  it("shows the count, 9+ over 9, and none at 0, in the accessible name", async () => {
    await show(3);
    await expect.element(bell("Updates, 3 unread")).toBeVisible();
    await expect.element(page.getByText("3", { exact: true })).toBeVisible();
  });

  it("shows 9+ over 9", async () => {
    await show(12);
    await expect.element(bell("Updates, 12 unread")).toBeVisible();
    await expect.element(page.getByText("9+")).toBeVisible();
  });

  it("has no badge at 0", async () => {
    await show(0);
    await expect.element(bell("Updates")).toBeVisible();
    await expect.element(page.getByText("0", { exact: true })).not.toBeInTheDocument();
  });

  it("lists items with unread dots and ages when opened", async () => {
    await show();
    await userEvent.click(bell());
    const panel = page.getByRole("dialog", { name: "Updates" });
    await expect.element(panel.getByText("Your payout was paid")).toBeVisible();
    await expect.element(panel.getByText("1h ago")).toBeVisible();
    expect(panel.getByText("Unread", { exact: true }).elements()).toHaveLength(2);
  });

  it("clicking an item marks it read and goes to its link", async () => {
    await show();
    await userEvent.click(bell());
    await userEvent.click(page.getByRole("link", { name: /Your payout was paid/ }));
    expect(fns.markMyNotificationsReadFn).toHaveBeenCalledWith({
      data: { input: { ids: [note(1).id] } },
    });
    await vi.waitFor(() =>
      expect(leave.leaveTo).toHaveBeenCalledWith("/account/claims/KRB-C-20931"),
    );
  });

  it("Mark all as read clears the dots and the badge", async () => {
    await show();
    await userEvent.click(bell());
    await userEvent.click(page.getByRole("button", { name: "Mark all as read" }));
    expect(fns.markMyNotificationsReadFn).toHaveBeenCalledWith({ data: { input: {} } });
    await expect.element(page.getByText("Unread", { exact: true }).first()).not.toBeInTheDocument();
    await expect.element(bell("Updates")).toBeVisible();
  });

  it("shows the empty state", async () => {
    fns.listMyNotificationsFn.mockResolvedValue([]);
    await show(0);
    await userEvent.click(bell());
    await expect
      .element(page.getByText("No updates yet. We’ll let you know here when something changes."))
      .toBeVisible();
  });

  it("closes on Escape and returns focus to the bell, and has a close button", async () => {
    await show();
    await userEvent.click(bell());
    await expect.element(page.getByRole("button", { name: "Close updates" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog", { name: "Updates" })).not.toBeInTheDocument();
    await expect.element(bell()).toHaveFocus();
  });

  it("asks again at once when the page says notifications were read (final review)", async () => {
    const { loadUnread } = await show(3);
    loadUnread.mockResolvedValue(0);
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    await expect.element(bell("Updates")).toBeVisible();
  });

  it("asks for the count itself when it isn't given one", async () => {
    const loadUnread = vi.fn().mockResolvedValue(4);
    await render(<NotificationBell loadUnread={loadUnread} />);
    await expect.element(bell("Updates, 4 unread")).toBeVisible();
  });
});
