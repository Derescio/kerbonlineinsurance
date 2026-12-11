import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { draftView, homeOption } from "./claims.fixtures";
import { WhatHappenedStep } from "./WhatHappenedStep";

// Step 2, "Tell us what happened" (6.4, decision 7), against a mocked save.

const fns = vi.hoisted(() => ({ saveMyClaimDetailsFn: vi.fn() }));
vi.mock("./server", () => fns);

beforeEach(() => {
  fns.saveMyClaimDetailsFn.mockReset();
  fns.saveMyClaimDetailsFn.mockResolvedValue({ ok: true, data: { version: 4 } });
});

const today = "2026-11-30";

async function show(draft = draftView()) {
  const onDone = vi.fn();
  await renderWithRouter(
    <WhatHappenedStep draft={draft} today={today} onDone={onDone} />,
    `/account/claims/${draft.reference}/what-happened`,
  );
  return { onDone };
}

const sent = () => fns.saveMyClaimDetailsFn.mock.lastCall![0].data;
const continueButton = () => page.getByRole("button", { name: "Continue to documents" });
const date = () => page.getByLabelText("Date of incident");

describe("WhatHappenedStep", () => {
  it("shows step 2 of 4, and the date picker's min and max are the policy's bounds", async () => {
    await show();
    await expect.element(page.getByText("Step 2 of 4")).toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("Tell us what happened");
    await expect.element(date()).toHaveAttribute("min", "2026-03-15");
    await expect.element(date()).toHaveAttribute("max", today);
  });

  it("Continue shows required errors for date, where and what happened; Save and exit doesn't", async () => {
    const { onDone } = await show();
    await userEvent.click(continueButton());
    await expect.element(page.getByText("Enter the date it happened")).toBeVisible();
    await expect.element(page.getByText("Tell us where it happened")).toBeVisible();
    await expect
      .element(page.getByText("Tell us what happened", { exact: true }).last())
      .toBeVisible();
    expect(fns.saveMyClaimDetailsFn).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Save and exit" }));
    expect(sent().input).toMatchObject({ mode: "draft", reference: "KRB-C-04821", version: 3 });
    expect(onDone).toHaveBeenCalledWith("exit", "KRB-C-04821");
  });

  it("the counter reads 0 / 2,000 characters and the box stops at 2,000", async () => {
    await show();
    const box = page.getByRole("textbox", { name: "Describe what happened" });
    await expect.element(page.getByText("0 / 2,000 characters")).toBeVisible();
    await expect.element(box).toHaveAttribute("maxlength", "2000");
    await userEvent.type(box, "Hit a bollard.");
    await expect.element(page.getByText("14 / 2,000 characters")).toBeVisible();
  });

  it("car shows its three chips and The police attended; home shows its three and I've reported it to the police", async () => {
    await show();
    for (const name of ["Rear-ended", "Another vehicle involved", "Someone was injured"]) {
      await expect.element(page.getByRole("button", { name })).toBeVisible();
    }
    await expect.element(page.getByRole("switch", { name: "The police attended" })).toBeVisible();

    await show(draftView({ policy: homeOption, incidentType: "escape_of_water" }));
    for (const name of [
      "Someone else caused it",
      "I can't live in my home",
      "I've had emergency repairs done",
    ]) {
      await expect.element(page.getByRole("button", { name })).toBeVisible();
    }
    await expect
      .element(page.getByRole("switch", { name: "I've reported it to the police" }))
      .toBeVisible();
  });

  it("the police reference shows only when police is on", async () => {
    await show();
    const reference = () => page.getByRole("textbox", { name: /Police reference/ });
    await expect.element(reference()).not.toBeInTheDocument();
    await userEvent.click(page.getByText("The police attended"));
    await expect.element(reference()).toBeVisible();
  });

  it("other people appear with the third-party chip, and add up to 3", async () => {
    await show();
    const people = () => page.getByRole("group", { name: /^Person \d/ });
    expect(people().elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Another vehicle involved" }));
    await expect.element(page.getByRole("group", { name: "Person 1" })).toBeVisible();
    await expect
      .element(
        page
          .getByRole("group", { name: "Person 1" })
          .getByRole("textbox", { name: "Registration" }),
      )
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "+ Add another person" }));
    await userEvent.click(page.getByRole("button", { name: "+ Add another person" }));
    expect(people().elements()).toHaveLength(3);
    await expect
      .element(page.getByRole("button", { name: "+ Add another person" }))
      .not.toBeInTheDocument();
  });

  it("home's people have no registration field", async () => {
    await show(draftView({ policy: homeOption, incidentType: "fire" }));
    await userEvent.click(page.getByRole("button", { name: "Someone else caused it" }));
    await expect
      .element(
        page
          .getByRole("group", { name: "Person 1" })
          .getByRole("textbox", { name: "Registration" }),
      )
      .not.toBeInTheDocument();
  });

  it("turning the chip off hides the people and the save sends none; blank people are dropped", async () => {
    await show(
      draftView({
        chips: { ...draftView().chips, otherVehicleInvolved: true },
        thirdParties: [
          {
            name: "Sam Lee",
            registration: null,
            insurerName: null,
            policyNumber: null,
            phone: null,
          },
        ],
      }),
    );
    await expect.element(page.getByRole("group", { name: "Person 1" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "+ Add another person" }));
    await userEvent.click(page.getByRole("button", { name: "Save and exit" }));
    expect(sent().input.thirdParties).toEqual([{ name: "Sam Lee" }]);

    await userEvent.click(page.getByRole("button", { name: "Another vehicle involved" }));
    await expect.element(page.getByRole("group", { name: "Person 1" })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Save and exit" }));
    expect(sent().input.thirdParties).toEqual([]);
    expect(sent().input.chips.otherVehicleInvolved).toBe(false);
  });

  it("home prefills where with the address", async () => {
    await show(draftView({ policy: homeOption, incidentType: "storm" }));
    await expect
      .element(page.getByRole("textbox", { name: "Where did it happen?" }))
      .toHaveValue("Flat 3, 28 Mare Street, London");
  });

  it("Continue saves in submit mode and moves on; Save and exit uses draft mode", async () => {
    const { onDone } = await show(
      draftView({
        day: "2026-11-20",
        time: "08:30",
        location: "A4 Bath Road, Reading",
        description: "Another car reversed into mine.",
      }),
    );
    await userEvent.click(continueButton());
    expect(sent()).toEqual({
      input: expect.objectContaining({
        mode: "submit",
        day: "2026-11-20",
        time: "08:30",
        location: "A4 Bath Road, Reading",
        description: "Another car reversed into mine.",
        policeAttended: false,
      }),
      idempotencyKey: expect.any(String),
    });
    expect(onDone).toHaveBeenCalledWith("details", "KRB-C-04821");
  });

  it("shows a server field error on its field", async () => {
    fns.saveMyClaimDetailsFn.mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Check the highlighted fields.",
        fields: { day: "Choose a day while you were covered, and not in the future" },
      },
    });
    await show(draftView({ day: "2026-11-20", location: "Home", description: "Leak." }));
    await userEvent.click(continueButton());
    await expect
      .element(date())
      .toHaveAccessibleDescription("Choose a day while you were covered, and not in the future");
  });

  it("Back goes to step 1", async () => {
    await show();
    await expect
      .element(page.getByRole("link", { name: "Back" }))
      .toHaveAttribute("href", "/account/claims/KRB-C-04821/incident");
  });
});

describe("WhatHappenedStep on a phone (Damion's manual check, 1 Dec 2026)", () => {
  it("fits a 390px screen without scrolling sideways", async () => {
    await page.viewport(390, 800);
    await show();
    await expect.element(page.getByText("Step 2 of 4")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});
