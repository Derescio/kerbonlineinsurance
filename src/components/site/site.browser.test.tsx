import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "vitest-browser-react";

import { Toaster } from "#/components/feedback/Toaster";
import { LOG_OUT_FAILED } from "#/features/auth/log-out";

import { demoNotice, mainNav } from "./links";
import { NotFound } from "./NotFound";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { SiteLayout } from "./SiteLayout";

// SiteLayout mounts the closure banner, whose server function the component project can't load
vi.mock("#/features/account/closure", () => ({
  getClosureBanner: vi.fn().mockResolvedValue(null),
  keepMyAccount: vi.fn(),
}));

/** The header toasts a failed log-out, so these renders sit under the toaster */
function renderChrome(ui: ReactNode) {
  return render(<Toaster>{ui}</Toaster>);
}

const client = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("#/features/auth/auth-client", () => ({ authClient: client }));
const leave = vi.hoisted(() => ({ leaveTo: vi.fn() }));
vi.mock("#/lib/leave", () => leave);

// The bell's list and marks (6.6); the count comes with the session hint
vi.mock("#/features/notifications/server", () => ({
  listMyNotificationsFn: vi.fn().mockResolvedValue([]),
  countMyUnreadFn: vi.fn().mockResolvedValue(0),
  markMyNotificationsReadFn: vi.fn(),
}));

/** The session hint's answer (6.1, decision 8); null leaves the request hanging */
function hint(signedIn: boolean | null, unread = 0) {
  const answer =
    signedIn === null
      ? new Promise<Response>(() => {})
      : Promise.resolve(Response.json({ signedIn, unread: signedIn ? unread : 0 }));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => answer),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SiteHeader", () => {
  it("links the wordmark home and names its links", async () => {
    hint(false);
    await renderChrome(<SiteHeader />);
    await expect
      .element(page.getByRole("link", { name: "Kerb home" }))
      .toHaveAttribute("href", "/");
    await expect
      .element(page.getByRole("link", { name: "Log in" }))
      .toHaveAttribute("href", "/login");
    // Signed out there's nothing to show, so no bell (6.6, decision 14)
    await expect.element(page.getByRole("button", { name: /^Updates/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole("link", { name: "Notifications" })).not.toBeInTheDocument();
  });

  it("shows the bell with the hint's unread count when signed in (6.6)", async () => {
    hint(true, 2);
    await renderChrome(<SiteHeader />);
    await expect.element(page.getByRole("button", { name: "Updates, 2 unread" })).toBeVisible();
  });

  it("has a named main nav with the four links at their paths", async () => {
    await page.viewport(1280, 800);
    await renderChrome(<SiteHeader />);
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect.element(nav).toBeVisible();
    for (const { label, href } of mainNav) {
      await expect.element(nav.getByRole("link", { name: label })).toHaveAttribute("href", href);
    }
  });

  it("marks the current section with aria-current", async () => {
    await page.viewport(1280, 800);
    await renderChrome(<SiteHeader pathname="/account/claims/new" />);
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect
      .element(nav.getByRole("link", { name: "Claims" }))
      .toHaveAttribute("aria-current", "page");
    await expect
      .element(nav.getByRole("link", { name: "Help" }))
      .not.toHaveAttribute("aria-current");
  });

  it("swaps the nav for a Menu button on mobile", async () => {
    await page.viewport(390, 800);
    await renderChrome(<SiteHeader />);
    await expect.element(page.getByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Menu" })).toBeVisible();
  });
});

describe("Mobile menu", () => {
  it("opens with the nav links, closes on Escape and returns focus to Menu", async () => {
    await page.viewport(390, 800);
    await renderChrome(<SiteHeader />);
    const menu = page.getByRole("button", { name: "Menu" });
    await expect.element(menu).toHaveAttribute("aria-expanded", "false");

    await menu.click();
    await expect.element(menu).toHaveAttribute("aria-expanded", "true");
    const dialog = page.getByRole("dialog", { name: "Menu" });
    await expect.element(dialog).toBeVisible();
    for (const { label, href } of mainNav) {
      await expect.element(dialog.getByRole("link", { name: label })).toHaveAttribute("href", href);
    }

    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(menu).toHaveAttribute("aria-expanded", "false");
    await expect.element(menu).toHaveFocus();
  });

  it("closes when a link is chosen", async () => {
    await page.viewport(390, 800);
    await renderChrome(<SiteHeader />);
    await page.getByRole("button", { name: "Menu" }).click();
    const dialog = page.getByRole("dialog", { name: "Menu" });
    const link = dialog.getByRole("link", { name: "Help" });
    // Don't leave the test page: cancel the navigation, keep the click
    link.element().addEventListener("click", (e) => e.preventDefault());
    await link.click();
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("closes with the Close button", async () => {
    await page.viewport(390, 800);
    await renderChrome(<SiteHeader />);
    await page.getByRole("button", { name: "Menu" }).click();
    const dialog = page.getByRole("dialog", { name: "Menu" });
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
  });
});

describe("SiteFooter", () => {
  it("has four named link groups and the demo line", async () => {
    await render(<SiteFooter />);
    for (const name of ["Insurance", "Claims", "Support", "Account"]) {
      await expect.element(page.getByRole("navigation", { name })).toBeVisible();
    }
    await expect
      .element(
        page
          .getByRole("navigation", { name: "Insurance" })
          .getByRole("link", { name: "Pet insurance" }),
      )
      .toHaveAttribute("href", "/insurance/pet");
    await expect
      .element(
        page
          .getByRole("navigation", { name: "Insurance" })
          .getByRole("link", { name: "Business insurance" }),
      )
      .toHaveAttribute("href", "/insurance/business");
    await expect.element(page.getByRole("contentinfo").getByText(demoNotice)).toBeVisible();
  });

  it("credits Opsed Solutions with a link to its site", async () => {
    await render(<SiteFooter />);
    await expect
      .element(page.getByRole("contentinfo").getByRole("link", { name: "Opsed Solutions" }))
      .toHaveAttribute("href", "https://www.opsedsolutions.com");
  });
});

describe("SiteLayout", () => {
  it("renders the demo banner, skip link, header, main and footer", async () => {
    await renderChrome(
      <SiteLayout>
        <h1>Page</h1>
      </SiteLayout>,
    );
    await expect
      .element(page.getByRole("region", { name: "Demo notice" }))
      .toHaveTextContent(demoNotice);
    await expect.element(page.getByRole("banner")).toBeVisible();
    await expect.element(page.getByRole("main")).toHaveAttribute("id", "main");
    await expect
      .element(page.getByRole("main").getByRole("heading", { name: "Page" }))
      .toBeVisible();
    await expect.element(page.getByRole("contentinfo")).toBeVisible();
  });

  it("puts the skip link first in the Tab order", async () => {
    await renderChrome(
      <SiteLayout>
        <h1>Page</h1>
      </SiteLayout>,
    );
    await userEvent.tab();
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect.element(skip).toHaveFocus();
    await expect.element(skip).toHaveAttribute("href", "#main");
    await expect.element(skip).toBeVisible();
  });
});

describe("NotFound", () => {
  it("says the page isn't built yet, inside the site chrome, with a link home", async () => {
    await renderChrome(<NotFound />);
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("This page isn't built yet");
    await expect.element(page.getByRole("banner")).toBeVisible();
    await expect.element(page.getByRole("contentinfo")).toBeVisible();
    await expect
      .element(page.getByRole("main").getByRole("link", { name: /home/i }))
      .toHaveAttribute("href", "/");
  });
});

describe("SiteHeader: My account when signed in (6.1, decision 8)", () => {
  it("shows Log in while the hint hasn't answered", async () => {
    hint(null);
    await renderChrome(<SiteHeader />);
    await expect.element(page.getByRole("link", { name: "Log in" })).toBeVisible();
    expect(fetch).toHaveBeenCalledWith("/api/session-hint", expect.anything());
  });

  it("keeps Log in when nobody is signed in, or the hint fails", async () => {
    hint(false);
    await renderChrome(<SiteHeader />);
    await expect.element(page.getByRole("link", { name: "Log in" })).toBeVisible();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );
    await renderChrome(<SiteHeader />);
    await expect.element(page.getByRole("link", { name: "Log in" }).first()).toBeVisible();
  });

  it("offers My account, with Overview and Log out, when signed in", async () => {
    await page.viewport(1280, 800);
    hint(true);
    await renderChrome(<SiteHeader />);
    const button = page.getByRole("button", { name: "My account" });
    await expect.element(button).toBeVisible();
    await expect.element(page.getByRole("link", { name: "Log in" })).not.toBeInTheDocument();

    await userEvent.click(button);
    await expect.element(button).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(page.getByRole("link", { name: "Overview" }))
      .toHaveAttribute("href", "/account");
    await userEvent.keyboard("{Escape}");
    await expect.element(button).toHaveAttribute("aria-expanded", "false");
    await expect.element(button).toHaveFocus();
  });

  it("logs out from the menu, then goes home", async () => {
    await page.viewport(1280, 800);
    hint(true);
    client.signOut.mockResolvedValue({});
    await renderChrome(<SiteHeader />);
    const button = page.getByRole("button", { name: "My account" });
    await userEvent.click(button);
    await userEvent.click(page.getByRole("button", { name: "Log out" }));
    await expect.poll(() => leave.leaveTo.mock.calls).toEqual([["/"]]);
    expect(client.signOut).toHaveBeenCalled();
    await expect.element(button).toHaveFocus();
  });

  it("stays on the page when log out fails", async () => {
    await page.viewport(1280, 800);
    hint(true);
    leave.leaveTo.mockClear();
    client.signOut.mockRejectedValue(new Error("offline"));
    await renderChrome(<SiteHeader />);
    await userEvent.click(page.getByRole("button", { name: "My account" }));
    await userEvent.click(page.getByRole("button", { name: "Log out" }));
    await expect.element(page.getByText(LOG_OUT_FAILED)).toBeVisible();
    expect(leave.leaveTo).not.toHaveBeenCalled();
  });

  it("doesn't change the account slot's width when the answer arrives", async () => {
    await page.viewport(1280, 800);
    let answer!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    const { container } = await renderChrome(<SiteHeader />);
    const slot = container.querySelector<HTMLElement>(".site-header__account")!;
    const before = slot.offsetWidth;
    answer(Response.json({ signedIn: true }));
    await expect.element(page.getByRole("button", { name: "My account" })).toBeVisible();
    expect(slot.offsetWidth).toBe(before);
  });

  it("lists Overview and Log out in the mobile menu when signed in", async () => {
    await page.viewport(390, 800);
    hint(true);
    await renderChrome(<SiteHeader />);
    await userEvent.click(page.getByRole("button", { name: "Menu" }));
    const sheet = page.getByRole("dialog", { name: "Menu" });
    await expect
      .element(sheet.getByRole("link", { name: "Overview" }))
      .toHaveAttribute("href", "/account");
    await expect.element(sheet.getByRole("button", { name: "Log out" })).toBeVisible();
  });
});
