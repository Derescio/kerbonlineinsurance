import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { carOption, draftView, homeOption } from "./claims.fixtures";
import { IncidentStep } from "./IncidentStep";

// Step 1, "What do you need to claim for?" (6.4, decision 6), against mocked writes.

const fns = vi.hoisted(() => ({ startMyClaimFn: vi.fn(), saveMyClaimIncidentFn: vi.fn() }));
vi.mock("./server", () => fns);

beforeEach(() => {
  fns.startMyClaimFn.mockReset();
  fns.saveMyClaimIncidentFn.mockReset();
});

const policies = [carOption, homeOption];
const STALE_CLAIM_COPY = "This claim was changed in another tab. Reload to see the latest.";

async function show(props: Partial<Parameters<typeof IncidentStep>[0]> = {}) {
  const onDone = vi.fn();
  const view = await renderWithRouter(
    <IncidentStep policies={policies} preselected={null} draft={null} onDone={onDone} {...props} />,
    "/account/claims/new",
  );
  return { onDone, view };
}

const continueButton = () => page.getByRole("button", { name: "Continue to incident details" });

describe("IncidentStep", () => {
  it("shows step 1 of 4 on the Figma stepper", async () => {
    await show();
    await expect.element(page.getByText("Step 1 of 4")).toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("What do you need to claim for?");
    for (const step of ["Incident", "Details", "Documents", "Review"]) {
      await expect
        .element(page.getByRole("navigation", { name: "Claim progress" }).getByText(step))
        .toBeVisible();
    }
  });

  it("with two eligible policies, Which policy? comes first, and the types follow the chosen product", async () => {
    await show();
    await expect.element(page.getByRole("group", { name: "Which policy?" })).toBeVisible();
    await expect
      .element(page.getByRole("radio", { name: "Collision or vehicle damage" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByText("Flat 3, 28 Mare Street · London"));
    await expect.element(page.getByRole("radio", { name: "Escape of water" })).toBeVisible();
    await expect.element(page.getByRole("radio", { name: "Burglary or theft" })).toBeVisible();
    await expect.element(page.getByRole("radio", { name: "Glass damage" })).not.toBeInTheDocument();
  });

  it("with one policy, or one preselected, the policy is a line with Change", async () => {
    await show({ policies: [carOption] });
    await expect
      .element(page.getByRole("group", { name: "Which policy?" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText("KR24 BXL · Volkswagen Golf")).toBeVisible();
    await expect.element(page.getByRole("radio", { name: "Glass damage" })).toBeVisible();

    await show({ preselected: homeOption.reference });
    await userEvent.click(page.getByRole("button", { name: "Change" }));
    await expect.element(page.getByRole("group", { name: "Which policy?" })).toBeVisible();
  });

  it("after Change, picking the same policy again brings the types back", async () => {
    await show({ preselected: carOption.reference });
    await userEvent.click(page.getByRole("button", { name: "Change" }));
    await userEvent.click(page.getByText("KR24 BXL · Volkswagen Golf"));
    await expect.element(page.getByRole("radio", { name: "Glass damage" })).toBeVisible();
  });

  it("Continue is disabled until a type is chosen", async () => {
    await show({ policies: [carOption] });
    await expect.element(continueButton()).toBeDisabled();
    await userEvent.click(page.getByRole("radio", { name: "Glass damage" }));
    await expect.element(continueButton()).toBeEnabled();
  });

  it("Continue calls start and moves on to details; Save and exit goes back to the centre", async () => {
    fns.startMyClaimFn.mockResolvedValue({
      ok: true,
      data: { reference: "KRB-C-00042", resumed: false },
    });
    const { onDone } = await show({ policies: [carOption] });
    await userEvent.click(page.getByRole("radio", { name: "Collision or vehicle damage" }));
    await userEvent.click(continueButton());
    expect(fns.startMyClaimFn).toHaveBeenCalledWith({
      data: {
        input: { policyReference: carOption.reference, incidentType: "collision" },
        idempotencyKey: expect.any(String),
      },
    });
    expect(onDone).toHaveBeenCalledWith("details", "KRB-C-00042");
  });

  it("Save and exit starts the claim and goes back to the centre", async () => {
    fns.startMyClaimFn.mockResolvedValue({
      ok: true,
      data: { reference: "KRB-C-00042", resumed: false },
    });
    const { onDone } = await show({ policies: [carOption] });
    await userEvent.click(page.getByRole("radio", { name: "Glass damage" }));
    await userEvent.click(page.getByRole("button", { name: "Save and exit" }));
    expect(onDone).toHaveBeenCalledWith("exit", "KRB-C-00042");
  });

  it("on a draft, it opens on the saved type, and Continue saves it with its version", async () => {
    fns.saveMyClaimIncidentFn.mockResolvedValue({ ok: true, data: { version: 4 } });
    const { onDone } = await show({ draft: draftView({ incidentType: "glass" }) });
    await expect.element(page.getByRole("radio", { name: "Glass damage" })).toBeChecked();
    await expect.element(page.getByRole("button", { name: "Change" })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("radio", { name: "Theft or attempted theft" }));
    await userEvent.click(continueButton());
    expect(fns.saveMyClaimIncidentFn).toHaveBeenCalledWith({
      data: {
        input: { reference: "KRB-C-04821", version: 3, incidentType: "theft" },
        idempotencyKey: expect.any(String),
      },
    });
    expect(onDone).toHaveBeenCalledWith("details", "KRB-C-04821");
  });

  it("a refusal shows its message and stays", async () => {
    fns.saveMyClaimIncidentFn.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: STALE_CLAIM_COPY, fields: {} },
    });
    const { onDone } = await show({ draft: draftView() });
    await userEvent.click(continueButton());
    await expect.element(page.getByRole("alert")).toHaveTextContent(STALE_CLAIM_COPY);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("lists each type's hint and the 999 line in Your policy", async () => {
    await show({ policies: [carOption] });
    const box = page.getByRole("region", { name: "Your policy" });
    await expect.element(box.getByText(/Windscreen, window or sunroof\./)).toBeVisible();
    await expect.element(box.getByText(/Call 999 first/)).toBeVisible();
  });
});
