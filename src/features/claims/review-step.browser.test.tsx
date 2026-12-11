import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import type { MyClaimFile } from "#/server/data/files";
import { renderWithRouter } from "#/test/router";

import { draftView, homeOption } from "./claims.fixtures";
import { ReviewStep } from "./ReviewStep";

// Step 4, "Review your claim" (6.5, decisions 6 and 7; Figma 293:13382, 293:14918, 293:15031),
// against a mocked submit.

const fns = vi.hoisted(() => ({
  submitMyClaimFn: vi.fn(),
  openClaimFileFn: vi.fn(),
  listMyClaimFilesFn: vi.fn(),
}));
vi.mock("./server", () => fns);
const nav = vi.hoisted(() => ({ goToSubmitted: vi.fn() }));
vi.mock("./navigation", () => nav);
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("#/lib/analytics", () => analytics);

beforeEach(() => {
  fns.submitMyClaimFn.mockReset();
  fns.submitMyClaimFn.mockResolvedValue({
    ok: true,
    data: { reference: "KRB-C-04821", alreadySubmitted: false },
  });
  nav.goToSubmitted.mockReset();
  analytics.track.mockReset();
});

const filled = draftView({
  day: "2026-09-24",
  time: "17:40",
  location: "A10, near Dalston Junction",
  description: "Traffic stopped suddenly. I braked but made contact with the car ahead.",
  chips: {
    rearEnded: false,
    otherVehicleInvolved: true,
    injuries: false,
    someoneElseResponsible: false,
    homeUninhabitable: false,
    emergencyRepairsDone: false,
  },
  thirdParties: [
    {
      name: "Sam Lee",
      registration: "AB12 CDE",
      insurerName: null,
      policyNumber: null,
      phone: null,
    },
  ],
});

function file(kind: MyClaimFile["kind"], n: number): MyClaimFile {
  return {
    id: `00000000-0000-7000-8000-00000000000${n}`,
    kind,
    status: "ready",
    mime: kind === "claim_document" ? "application/pdf" : "image/webp",
    sizeBytes: 1_000_000,
    width: null,
    height: null,
    createdAt: new Date("2026-11-30T17:00:00Z"),
    confirmedAt: null,
    thumbUrl: kind === "claim_photo" ? "data:image/gif;base64,R0lGODlhAQABAAAAACw=" : null,
  };
}

async function show(draft = filled, files: MyClaimFile[] = []) {
  await renderWithRouter(
    <ReviewStep draft={draft} files={files} />,
    `/account/claims/${draft.reference}/review`,
  );
}

const submitButton = () => page.getByRole("button", { name: /Submit claim|Submitting/ });
// The input sits under its styled box, so a person (and the test) clicks the label
const declaration = () => page.getByText("Accuracy declaration");

describe("ReviewStep", () => {
  it("shows step 4 of 4 with the incident, the chips, the police line and the statement", async () => {
    await show();
    await expect.element(page.getByText("Step 4 of 4")).toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("Review your claim");
    const incident = page.getByRole("region", { name: "Incident" });
    await expect.element(incident.getByText("Collision or vehicle damage")).toBeVisible();
    await expect.element(incident.getByText("24 Sep 2026 · 17:40")).toBeVisible();
    await expect.element(incident.getByText("A10, near Dalston Junction")).toBeVisible();
    await expect.element(incident.getByText("Another vehicle involved")).toBeVisible();
    await expect.element(incident.getByText("No", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("region", { name: "Your statement" }).getByText(/Traffic stopped/))
      .toBeVisible();
  });

  it("shows Other people involved with registration on a car claim", async () => {
    await show();
    const people = page.getByRole("region", { name: "Other people involved" });
    await expect.element(people.getByText("Sam Lee · AB12 CDE")).toBeVisible();
  });

  it("shows no Other people involved on a home claim without parties", async () => {
    await show(
      draftView({
        ...filled,
        policy: homeOption,
        incidentType: "escape_of_water",
        thirdParties: [],
      }),
    );
    await expect
      .element(page.getByRole("region", { name: "Other people involved" }))
      .not.toBeInTheDocument();
  });

  it("shows the documents with thumbnails and named PDFs", async () => {
    await show(filled, [file("claim_photo", 1), file("claim_photo", 2), file("claim_document", 3)]);
    const docs = page.getByRole("region", { name: "Documents" });
    await expect.element(docs.getByRole("img", { name: "Photo 2" })).toBeVisible();
    await expect
      .element(docs.getByRole("button", { name: "Document_1_KRB-C-04821" }))
      .toBeVisible();
  });

  it("with no files says so", async () => {
    await show(filled, []);
    await expect.element(page.getByText("No photos added")).toBeVisible();
    await expect.element(page.getByText("No documents added")).toBeVisible();
  });

  it("shows the excess, the expected review and when the draft was saved, in London time", async () => {
    await show();
    const summary = page.getByRole("region", { name: "Claim summary" });
    await expect.element(summary.getByText("1–2 working days")).toBeVisible();
    await expect.element(summary.getByText("£350")).toBeVisible();
    // 17:56 UTC on 30 November is 17:56 in London (GMT)
    await expect.element(page.getByText("Your draft was saved at 17:56.")).toBeVisible();
    await expect.element(page.getByText(/normally reviews vehicle damage within/)).toBeVisible();
  });

  it("refuses to submit until the declaration is ticked", async () => {
    await show();
    await submitButton().click();
    await expect
      .element(page.getByText("Tick the declaration to submit your claim."))
      .toBeVisible();
    expect(fns.submitMyClaimFn).not.toHaveBeenCalled();
  });

  it("submits with the version and a key, tracks it and goes to the Submitted page", async () => {
    let finish: () => void = () => {};
    fns.submitMyClaimFn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ ok: true, data: { reference: "KRB-C-04821", alreadySubmitted: false } });
        }),
    );
    await show();
    await declaration().click();
    await submitButton().click();
    await expect.element(page.getByRole("button", { name: "Submitting…" })).toBeDisabled();
    finish();
    await vi.waitFor(() => expect(nav.goToSubmitted).toHaveBeenCalledWith("KRB-C-04821"));
    const sent = fns.submitMyClaimFn.mock.lastCall![0].data;
    expect(sent.input).toEqual({ reference: "KRB-C-04821", version: 3, declarationAccepted: true });
    expect(sent.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(analytics.track).toHaveBeenCalledWith("claim_submitted", {
      product: "car",
      incident_type: "collision",
    });
  });

  it("alreadySubmitted also goes to the Submitted page", async () => {
    fns.submitMyClaimFn.mockResolvedValueOnce({
      ok: true,
      data: { reference: "KRB-C-04821", alreadySubmitted: true },
    });
    await show();
    await declaration().click();
    await submitButton().click();
    await vi.waitFor(() => expect(nav.goToSubmitted).toHaveBeenCalledWith("KRB-C-04821"));
  });

  it("shows a refusal, and a missing-details refusal links to that step", async () => {
    fns.submitMyClaimFn.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Some details are missing. Check Details.",
        fields: {},
      },
    });
    await show();
    await declaration().click();
    await submitButton().click();
    await expect.element(page.getByText("Some details are missing. Check Details.")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Go to Details" }))
      .toHaveAttribute("href", "/account/claims/KRB-C-04821/what-happened");
    expect(nav.goToSubmitted).not.toHaveBeenCalled();
  });

  it("Edit statement, Edit, Manage documents and Edit incident details link to their steps", async () => {
    await show();
    const base = "/account/claims/KRB-C-04821";
    await expect
      .element(page.getByRole("link", { name: "Edit statement" }))
      .toHaveAttribute("href", `${base}/what-happened`);
    await expect
      .element(page.getByRole("link", { name: "Edit other people involved" }))
      .toHaveAttribute("href", `${base}/what-happened`);
    await expect
      .element(page.getByRole("link", { name: "Manage documents" }))
      .toHaveAttribute("href", `${base}/documents`);
    await expect
      .element(page.getByRole("link", { name: "Edit incident details" }))
      .toHaveAttribute("href", `${base}/incident`);
  });
});

describe("ReviewStep, from the checkpoint review", () => {
  it("a refusal for an unfinished upload links to Documents", async () => {
    fns.submitMyClaimFn.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Wait for your uploads to finish, or remove the ones that didn't.",
        fields: {},
      },
    });
    await show();
    await declaration().click();
    await submitButton().click();
    await expect
      .element(page.getByRole("link", { name: "Go to Documents" }))
      .toHaveAttribute("href", "/account/claims/KRB-C-04821/documents");
  });

  it("a thumbnail whose link expired is fetched again", async () => {
    const fresh = {
      ...file("claim_photo", 1),
      thumbUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=#fresh",
    };
    fns.listMyClaimFilesFn.mockResolvedValue([fresh]);
    await show(filled, [file("claim_photo", 1)]);
    page.getByRole("img", { name: "Photo 1" }).element().dispatchEvent(new Event("error"));
    await vi.waitFor(() =>
      expect(page.getByRole("img", { name: "Photo 1" }).element().getAttribute("src")).toBe(
        fresh.thumbUrl,
      ),
    );
  });

  it("a photo without a thumbnail link shows a placeholder, not an empty image", async () => {
    await show(filled, [{ ...file("claim_photo", 1), thumbUrl: null }]);
    const photo = page.getByRole("img", { name: "Photo 1" }).element();
    expect(photo.tagName).not.toBe("IMG");
  });
});

describe("ReviewStep, document names", () => {
  it("numbers PDFs by their place among the claim's documents, as step 3 does", async () => {
    const pending = { ...file("claim_document", 4), status: "pending" as const };
    await show(filled, [pending, file("claim_document", 5)]);
    const docs = page.getByRole("region", { name: "Documents" });
    await expect
      .element(docs.getByRole("button", { name: "Document_2_KRB-C-04821" }))
      .toBeVisible();
  });
});

describe("ReviewStep on a phone (Damion's manual check, 1 Dec 2026)", () => {
  it("fits a 390px screen without scrolling sideways", async () => {
    await page.viewport(390, 800);
    await show(filled, [file("claim_photo", 1), file("claim_document", 2)]);
    await expect.element(page.getByText("Step 4 of 4")).toBeVisible();
    // The current step's label still shows; the stepper doesn't push the page wider
    await expect.element(page.getByText("Review", { exact: true })).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});
