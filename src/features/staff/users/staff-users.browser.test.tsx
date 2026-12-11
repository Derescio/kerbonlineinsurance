import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { NOT_FRESH, STAFF_CHANGED, type StaffActions, type StaffListing } from "../types";
import { NoStaffAccess } from "./NoStaffAccess";
import { StaffList } from "./StaffList";
import { activeListing, deactivatedListing, priya, rosa, sam } from "./staff-users.fixtures";

// The staff page (6.8b; frames 344:14651 to 344:17255)

const client = vi.hoisted(() => ({ twoFactor: { verifyTotp: vi.fn() } }));
vi.mock("#/features/auth/auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#/features/auth/auth-client")>()),
  authClient: client,
}));

const LAST_ADMIN = "Kerb needs at least one active admin.";

const actions = {
  add: vi.fn(),
  changeRoles: vi.fn(),
  deactivate: vi.fn(),
  reactivate: vi.fn(),
  openClaimCount: vi.fn(),
};
const onChanged = vi.fn();

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockReset();
  onChanged.mockReset();
  actions.openClaimCount.mockResolvedValue({ count: 3 });
  window.localStorage.clear();
  client.twoFactor.verifyTotp.mockReset().mockResolvedValue({ data: {}, error: null });
});

async function show(
  status: "active" | "deactivated" = "active",
  listing: StaffListing = status === "active" ? activeListing : deactivatedListing,
) {
  await page.viewport(1440, 900);
  return renderWithRouter(
    <StaffList
      status={status}
      listing={listing}
      actions={actions as unknown as StaffActions}
      onChanged={onChanged}
    />,
    "/admin/users",
  );
}

const row = (name: string) => page.getByRole("listitem").filter({ hasText: name });
const ok = <T,>(data: T) => ({ ok: true as const, data });
const refused = (message: string, fields: Record<string, string> = {}) => ({
  ok: false as const,
  error: { code: "VALIDATION" as const, message, fields },
});

describe("the list", () => {
  it("links each row to that person's activity on the audit log, on both tabs (6.8c)", async () => {
    await show();
    await expect
      .element(row("Priya Shah").getByRole("link", { name: "View activity" }))
      .toHaveAttribute("href", `/admin/audit?person=${priya.userId}`);
    await expect
      .element(row("Rosa Alvarez").getByRole("link", { name: "View activity" }))
      .toBeVisible();
  });

  it("links a deactivated person's activity too (6.8c)", async () => {
    await show("deactivated");
    const links = page.getByRole("link", { name: "View activity" }).elements();
    expect(links.length).toBeGreaterThan(0);
  });

  it("has tabs as links with counts, the current one marked", async () => {
    await show();
    const tabs = page.getByRole("navigation", { name: "Staff status" });
    const active = tabs.getByRole("link", { name: "Active 3" });
    await expect.element(active).toHaveAttribute("href", "/admin/users?status=active");
    await expect.element(active).toHaveAttribute("aria-current", "page");
    await expect
      .element(tabs.getByRole("link", { name: "Deactivated 1" }))
      .toHaveAttribute("href", "/admin/users?status=deactivated");
  });

  it("shows each person's name, code, email, start date and roles", async () => {
    await show();
    const r = row("Priya Shah");
    await expect.element(r.getByText("H-002 · priya.shah@kerb.example")).toBeVisible();
    await expect.element(r.getByText("Started 14 Oct 2026")).toBeVisible();
    await expect.element(r.getByText("Admin", { exact: true })).toBeVisible();
    await expect.element(r.getByText("Claims handler", { exact: true })).toBeVisible();
    // Admin first, as the frames show
    expect(r.element().querySelector(".staff-row__roles")?.textContent).toBe("AdminClaims handler");
    await expect.element(r.getByRole("button", { name: "Change roles" })).toBeVisible();
    await expect.element(r.getByRole("button", { name: "Deactivate" })).toBeVisible();
  });

  it("marks your own row You, with no Deactivate", async () => {
    await show();
    const r = row("Rosa Alvarez");
    await expect.element(r.getByText("You", { exact: true })).toBeVisible();
    await expect.element(r.getByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
  });

  it("shows deactivated rows with both dates and only Reactivate", async () => {
    await show("deactivated");
    const r = row("Lee Wong");
    await expect.element(r.getByText("Started 2 Nov 2026 · Deactivated 1 Dec 2026")).toBeVisible();
    await expect.element(r.getByRole("button", { name: "Reactivate" })).toBeVisible();
    await expect.element(r.getByRole("button", { name: "Change roles" })).not.toBeInTheDocument();
  });

  it("says so when no one is deactivated", async () => {
    await show("deactivated", { members: [], counts: { active: 3, deactivated: 0 } });
    await expect.element(page.getByText("No deactivated staff.")).toBeVisible();
  });

  it("renders text as text", async () => {
    await show("active", {
      members: [{ ...sam, displayName: "<script>alert(1)</script>" }],
      counts: { active: 1, deactivated: 0 },
    });
    await expect.element(page.getByText("<script>alert(1)</script>")).toBeVisible();
  });
});

describe("Add staff", () => {
  async function openAdd() {
    await show();
    await page.getByRole("button", { name: "Add staff" }).click();
    return page.getByRole("dialog", { name: "Add staff" });
  }

  it("offers Data uploader with its line (6.12, frame 393:27935)", async () => {
    const dialog = await openAdd();
    const role = dialog.getByRole("checkbox", { name: "Data uploader" });
    await expect.element(role).toBeVisible();
    await expect
      .element(role)
      .toHaveAccessibleDescription(
        "Uploads marketing data for the pipeline. Can’t see claims, referrals or customers.",
      );
  });

  it("needs a role before sending", async () => {
    const dialog = await openAdd();
    await dialog.getByLabelText("Email").fill("sam.patel@kerb.example");
    await dialog.getByLabelText("Display name").fill("Sam Patel");
    await dialog.getByRole("button", { name: "Add staff" }).click();
    await expect.element(dialog.getByText("Choose at least one role.")).toBeVisible();
    expect(actions.add).not.toHaveBeenCalled();
  });

  it("shows the server's refusal on the email field", async () => {
    const message = "No account uses that email. They need to sign up first.";
    actions.add.mockResolvedValue(refused(message, { email: message }));
    const dialog = await openAdd();
    await dialog.getByLabelText("Email").fill("nobody@kerb.example");
    await dialog.getByLabelText("Display name").fill("Nobody");
    await dialog.getByText("Claims handler", { exact: true }).click();
    await dialog.getByRole("button", { name: "Add staff" }).click();
    await expect.element(dialog.getByLabelText("Email")).toHaveAccessibleDescription(message);
  });

  it("sends trimmed values, then closes with a toast and refreshes", async () => {
    actions.add.mockResolvedValue(
      ok({
        userId: "u-sam",
        staffCode: "H-004",
        roles: ["claims_handler"],
      }),
    );
    const dialog = await openAdd();
    await dialog.getByLabelText("Email").fill("  sam.patel@kerb.example ");
    await dialog.getByLabelText("Display name").fill(" Sam Patel ");
    await dialog.getByText("Claims handler", { exact: true }).click();
    await dialog.getByRole("button", { name: "Add staff" }).click();
    expect(actions.add).toHaveBeenCalledWith(
      { email: "sam.patel@kerb.example", displayName: "Sam Patel", roles: ["claims_handler"] },
      expect.any(String),
    );
    await expect.element(page.getByText("Sam Patel added as Claims handler (H-004)")).toBeVisible();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it("takes focus, closes on Escape and returns focus to Add staff", async () => {
    const dialog = await openAdd();
    await expect.element(dialog.getByLabelText("Email")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Add staff" })).toHaveFocus();
  });
});

describe("Change roles", () => {
  it("pre-ticks the roles and sends what the admin saw", async () => {
    actions.changeRoles.mockResolvedValue(ok({ userId: priya.userId, roles: ["admin"] }));
    await show();
    await row("Priya Shah").getByRole("button", { name: "Change roles" }).click();
    const dialog = page.getByRole("dialog", { name: "Change Priya Shah's roles" });
    await expect.element(dialog.getByLabelText("Admin")).toBeChecked();
    await expect.element(dialog.getByLabelText("Claims handler")).toBeChecked();
    await dialog.getByText("Claims handler", { exact: true }).click();
    await dialog.getByRole("button", { name: "Save roles" }).click();
    expect(actions.changeRoles).toHaveBeenCalledWith(
      { userId: priya.userId, seenRoles: ["admin", "claims_handler"], roles: ["admin"] },
      expect.any(String),
    );
    await expect.element(dialog).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it("disables your own Admin box and says why", async () => {
    await show();
    await row("Rosa Alvarez").getByRole("button", { name: "Change roles" }).click();
    const dialog = page.getByRole("dialog", { name: "Change Rosa Alvarez's roles" });
    await expect.element(dialog.getByLabelText("Admin")).toBeDisabled();
    await expect.element(dialog.getByText("You can't remove your own admin access.")).toBeVisible();
  });

  it("shows the last-admin refusal in the dialog", async () => {
    actions.changeRoles.mockResolvedValue(refused(LAST_ADMIN));
    await show();
    await row("Priya Shah").getByRole("button", { name: "Change roles" }).click();
    const dialog = page.getByRole("dialog", { name: "Change Priya Shah's roles" });
    await dialog.getByText("Admin", { exact: true }).click();
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect.element(dialog.getByText(LAST_ADMIN)).toBeVisible();
  });
});

describe("Deactivate and Reactivate", () => {
  it("says how many open claims go back, then deactivates", async () => {
    actions.deactivate.mockResolvedValue(
      ok({ userId: sam.userId, revokedSessions: 1, returnedClaims: 3 }),
    );
    await show();
    await row("Sam Patel").getByRole("button", { name: "Deactivate" }).click();
    const dialog = page.getByRole("dialog", { name: "Deactivate Sam Patel?" });
    await expect
      .element(
        dialog.getByText(
          "They're signed out now and can't open staff pages. Sam has 3 open claims. They go back to the queue.",
        ),
      )
      .toBeVisible();
    await dialog.getByRole("button", { name: "Deactivate" }).click();
    expect(actions.deactivate).toHaveBeenCalledWith(sam.userId, expect.any(String));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it("leaves out the claims sentence when there are none", async () => {
    actions.openClaimCount.mockResolvedValue({ count: 0 });
    await show();
    await row("Sam Patel").getByRole("button", { name: "Deactivate" }).click();
    const dialog = page.getByRole("dialog", { name: "Deactivate Sam Patel?" });
    await expect
      .element(
        dialog.getByText("They're signed out now and can't open staff pages.", { exact: true }),
      )
      .toBeVisible();
  });

  it("lists the roles a reactivation gives back", async () => {
    actions.reactivate.mockResolvedValue(ok({ userId: "u-lee", roles: ["claims_handler"] }));
    await show("deactivated");
    await row("Lee Wong").getByRole("button", { name: "Reactivate" }).click();
    const dialog = page.getByRole("dialog", { name: "Reactivate Lee Wong?" });
    await expect
      .element(
        dialog.getByText(
          "They get back their roles: Claims handler. Their claims stay in the queue.",
        ),
      )
      .toBeVisible();
    await dialog.getByRole("button", { name: "Reactivate" }).click();
    expect(actions.reactivate).toHaveBeenCalledWith("u-lee", expect.any(String));
  });
});

describe("refusals", () => {
  it("shows STAFF_CHANGED above the list with Reload", async () => {
    actions.deactivate.mockResolvedValue(refused(STAFF_CHANGED));
    await show();
    await row("Sam Patel").getByRole("button", { name: "Deactivate" }).click();
    await page
      .getByRole("dialog", { name: "Deactivate Sam Patel?" })
      .getByRole("button", { name: "Deactivate" })
      .click();
    await expect.element(page.getByRole("alert")).toHaveTextContent(`${STAFF_CHANGED}Reload`);
    onChanged.mockReset();
    await page.getByRole("button", { name: "Reload" }).click();
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("opens Confirm it's you on NOT_FRESH, and retries with the same key", async () => {
    actions.deactivate
      .mockResolvedValueOnce(refused(NOT_FRESH))
      .mockResolvedValueOnce(ok({ userId: sam.userId, revokedSessions: 0, returnedClaims: 0 }));
    await show();
    await row("Sam Patel").getByRole("button", { name: "Deactivate" }).click();
    await page
      .getByRole("dialog", { name: "Deactivate Sam Patel?" })
      .getByRole("button", { name: "Deactivate" })
      .click();
    const confirm = page.getByRole("dialog", { name: "Confirm it's you" });
    await expect.element(confirm).toBeVisible();
    expect(actions.deactivate).toHaveBeenCalledOnce();
    await userEvent.fill(confirm.getByLabelText("6-digit code"), "482913");
    await userEvent.click(confirm.getByRole("button", { name: "Confirm" }));
    await expect.poll(() => actions.deactivate.mock.calls.length).toBe(2);
    const [first, second] = actions.deactivate.mock.calls;
    expect(second).toEqual(first);
    await expect
      .element(page.getByRole("dialog", { name: "Deactivate Sam Patel?" }))
      .not.toBeInTheDocument();
  });
});

describe("no access", () => {
  it("tells a claims handler they can't use the page", async () => {
    await renderWithRouter(<NoStaffAccess />, "/admin/users");
    await expect.element(page.getByText("You don’t have access to staff.")).toBeVisible();
  });
});

// rosa is used for the own-row tests through activeListing
void rosa;
