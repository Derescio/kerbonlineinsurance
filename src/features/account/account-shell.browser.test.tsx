import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { LOG_OUT_FAILED } from "../auth/log-out";
import { AccountShell } from "./AccountShell";

// The account header (6.1, decision 1; Figma 258:3608 and 258:3683) and the settings that moved
// off the Overview to /account/settings (decision 2).

vi.mock("./closure", () => ({
  getClosureBanner: vi.fn().mockResolvedValue(null),
  keepMyAccount: vi.fn(),
}));
const client = vi.hoisted(() => ({ signOut: vi.fn(), linkSocial: vi.fn() }));
vi.mock("../auth/auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../auth/auth-client")>()),
  authClient: client,
}));
const leave = vi.hoisted(() => ({ leaveTo: vi.fn() }));
vi.mock("#/lib/leave", () => leave);
const bell = vi.hoisted(() => ({
  listMyNotificationsFn: vi.fn(),
  countMyUnreadFn: vi.fn(),
  markMyNotificationsReadFn: vi.fn(),
}));
vi.mock("#/features/notifications/server", () => bell);

beforeEach(() => {
  vi.clearAllMocks();
  client.signOut.mockResolvedValue({});
  client.linkSocial.mockResolvedValue({ data: {}, error: null });
  bell.countMyUnreadFn.mockResolvedValue(3);
  bell.listMyNotificationsFn.mockResolvedValue([]);
});

describe("avatar initials", () => {
  async function avatar(name: string) {
    await renderWithRouter(
      <AccountShell name={name}>
        <p>Body</p>
      </AccountShell>,
      "/account",
    );
    return page.getByRole("button", { name: /account menu$/ });
  }

  it("uses the first and last words' first letters", async () => {
    await expect.element(await avatar("maya van der berg")).toHaveTextContent("MB");
  });
  it("has one letter for one word", async () => {
    await expect.element(await avatar("Cher")).toHaveTextContent("C");
  });
  it("shows ? when there is no name", async () => {
    await expect.element(await avatar("   ")).toHaveTextContent("?");
  });
});

describe("AccountShell", () => {
  it("has the Overview, Policies, Claims and Documents tabs in that order, and the bell (6.6)", async () => {
    await renderWithRouter(
      <AccountShell name="Maya Patel" current="overview">
        <p>Body</p>
      </AccountShell>,
      "/account",
    );
    const nav = page.getByRole("navigation", { name: "Account" });
    await expect
      .element(nav.getByRole("link", { name: "Overview" }))
      .toHaveAttribute("aria-current", "page");
    await expect
      .element(nav.getByRole("link", { name: "Policies" }))
      .toHaveAttribute("href", "/account/policies");
    await expect
      .element(nav.getByRole("link", { name: "Documents" }))
      .toHaveAttribute("href", "/account/documents");
    await expect
      .element(nav.getByRole("link", { name: "Claims" }))
      .toHaveAttribute("href", "/account/claims");
    expect(
      nav
        .getByRole("link")
        .elements()
        .map((a) => a.textContent),
    ).toEqual(["Overview", "Policies", "Claims", "Documents"]);
    await expect.element(page.getByRole("button", { name: "Updates, 3 unread" })).toBeVisible();
    await expect.element(page.getByRole("main")).toHaveTextContent("Body");
  });

  it("puts the bell beside the avatar on a phone, not mid-row (6.6, phone check)", async () => {
    await page.viewport(390, 800);
    try {
      await renderWithRouter(
        <AccountShell name="Maya Patel" current="claims">
          <p>Body</p>
        </AccountShell>,
        "/account/claims",
      );
      const bellBox = page
        .getByRole("button", { name: /^Updates/ })
        .element()
        .getBoundingClientRect();
      const avatar = page
        .getByRole("button", { name: /account menu$/ })
        .element()
        .getBoundingClientRect();
      expect(avatar.left - bellBox.right).toBeLessThan(40);
      expect(avatar.left - bellBox.right).toBeGreaterThanOrEqual(0);
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it.each([
    ["policies", "Policies"],
    ["claims", "Claims"],
    ["documents", "Documents"],
  ] as const)("marks %s as the current tab, and only it", async (current, label) => {
    await renderWithRouter(
      <AccountShell name="Maya Patel" current={current}>
        <p>Body</p>
      </AccountShell>,
      `/account/${current}`,
    );
    const nav = page.getByRole("navigation", { name: "Account" });
    await expect
      .element(nav.getByRole("link", { name: label }))
      .toHaveAttribute("aria-current", "page");
    await expect
      .element(nav.getByRole("link", { name: "Overview" }))
      .not.toHaveAttribute("aria-current");
  });

  it("opens the avatar menu with Account settings and Log out, and closes on Escape", async () => {
    await renderWithRouter(
      <AccountShell name="Maya Patel" current="overview">
        <p>Body</p>
      </AccountShell>,
      "/account",
    );
    // Its name starts with what it shows, for voice control (WCAG 2.5.3)
    const avatar = page.getByRole("button", { name: "MP, account menu", exact: true });
    await expect.element(avatar).toHaveTextContent("MP");
    await userEvent.click(avatar);
    await expect
      .element(page.getByRole("link", { name: "Account settings" }))
      .toHaveAttribute("href", "/account/settings");
    await userEvent.keyboard("{Escape}");
    await expect.element(avatar).toHaveAttribute("aria-expanded", "false");
    await expect.element(avatar).toHaveFocus();
  });

  it("logs out from the avatar menu, then goes home", async () => {
    await renderWithRouter(
      <AccountShell name="Maya Patel" current="overview">
        <p>Body</p>
      </AccountShell>,
      "/account",
    );
    const avatar = page.getByRole("button", { name: "MP, account menu" });
    await userEvent.click(avatar);
    await userEvent.click(page.getByRole("button", { name: "Log out" }));
    await expect.poll(() => leave.leaveTo.mock.calls).toEqual([["/"]]);
    expect(client.signOut).toHaveBeenCalled();
    await expect.element(avatar).toHaveFocus();
  });

  it("stays signed in and says so when log out fails", async () => {
    client.signOut.mockResolvedValue({ error: { status: 500 } });
    await renderWithRouter(
      <AccountShell name="Maya Patel" current="overview">
        <p>Body</p>
      </AccountShell>,
      "/account",
    );
    const avatar = page.getByRole("button", { name: "MP, account menu" });
    await userEvent.click(avatar);
    await userEvent.click(page.getByRole("button", { name: "Log out" }));
    await expect.element(page.getByText(LOG_OUT_FAILED)).toBeVisible();
    expect(leave.leaveTo).not.toHaveBeenCalled();
    await expect.element(avatar).toHaveFocus();
  });

  it("closes the avatar menu when Tab leaves it", async () => {
    await renderWithRouter(
      <AccountShell name="Maya Patel" current="overview">
        <p>Body</p>
      </AccountShell>,
      "/account",
    );
    const avatar = page.getByRole("button", { name: "MP, account menu" });
    await userEvent.click(avatar);
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await expect.element(avatar).toHaveAttribute("aria-expanded", "false");
  });
});
