import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { UploadError } from "#/features/uploads/client";
import type { MyClaimFile } from "#/server/data/files";
import { renderWithRouter } from "#/test/router";

import { draftView, homeOption } from "./claims.fixtures";
import { DocumentsStep } from "./DocumentsStep";

// Step 3, "Add photos and documents" (6.5, decisions 3–5; Figma 293:15424, 293:15144, 293:14205),
// against a mocked upload and mocked server functions.

const fns = vi.hoisted(() => ({
  claimUploadDeps: { createUpload: vi.fn(), confirmUpload: vi.fn(), put: vi.fn() },
  removeClaimFileFn: vi.fn(),
  listMyClaimFilesFn: vi.fn(),
}));
vi.mock("./server", () => fns);

const upload = vi.hoisted(() => ({ uploadFile: vi.fn() }));
vi.mock("#/features/uploads/client", async (original) => ({
  ...(await original<typeof import("#/features/uploads/client")>()),
  uploadFile: upload.uploadFile,
}));

let nextId = 0;
function stored(kind: MyClaimFile["kind"], status: MyClaimFile["status"] = "ready"): MyClaimFile {
  nextId += 1;
  return {
    id: `00000000-0000-7000-8000-${String(nextId).padStart(12, "0")}`,
    kind,
    status,
    mime: kind === "claim_document" ? "application/pdf" : "image/webp",
    sizeBytes: 2_400_000,
    width: kind === "claim_photo" ? 2048 : null,
    height: kind === "claim_photo" ? 1366 : null,
    createdAt: new Date("2026-11-30T17:00:00Z"),
    confirmedAt: null,
    thumbUrl:
      kind === "claim_photo" && status === "ready"
        ? "data:image/gif;base64,R0lGODlhAQABAAAAACw="
        : null,
  };
}

const jpeg = (name = "front.jpg") => new File([new Uint8Array(8)], name, { type: "image/jpeg" });
const pdf = (name = "estimate.pdf") =>
  new File([new Uint8Array(8)], name, { type: "application/pdf" });

/** What the mocked server holds: the page re-reads it after each batch */
let serverFiles: MyClaimFile[] = [];

beforeEach(async () => {
  await page.viewport(1280, 900);
  upload.uploadFile.mockReset();
  upload.uploadFile.mockImplementation(async (_file, target, _deps, onProgress) => {
    onProgress?.(1);
    const row = stored(target.kind);
    serverFiles.push(row);
    return { fileId: row.id, status: "ready", message: null };
  });
  fns.removeClaimFileFn.mockReset();
  fns.removeClaimFileFn.mockImplementation(async ({ data }) => ({
    ok: true,
    data: { fileId: data.fileId, status: "deleted" },
  }));
  fns.listMyClaimFilesFn.mockReset();
  fns.claimUploadDeps.createUpload.mockReset();
});

async function show(files: MyClaimFile[] = [], draft = draftView()) {
  // After a batch the page re-reads the server’s list; by default it echoes what’s uploaded so far
  serverFiles = [...files];
  fns.listMyClaimFilesFn.mockImplementation(async () => serverFiles);
  const onDone = vi.fn();
  await renderWithRouter(
    <DocumentsStep draft={draft} files={files} onDone={onDone} />,
    `/account/claims/${draft.reference}/documents`,
  );
  return { onDone };
}

const photosInput = () =>
  page.getByLabelText("Choose photos", { exact: true }).element() as HTMLInputElement;
const pdfInput = () =>
  page.getByLabelText("Choose PDFs", { exact: true }).element() as HTMLInputElement;

describe("DocumentsStep", () => {
  it("shows step 3 of 4, both sections with counters and car’s hints", async () => {
    await show([stored("claim_photo"), stored("claim_document")]);
    await expect.element(page.getByText("Step 3 of 4")).toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("Add photos and documents");
    const photos = page.getByRole("region", { name: "Damage photos" });
    const docs = page.getByRole("region", { name: "Documents" });
    await expect.element(photos.getByText("1 of 10")).toBeVisible();
    await expect.element(docs.getByText("1 of 5")).toBeVisible();
    await expect
      .element(photos.getByText(/Clear photos of the damage from a few angles/))
      .toBeVisible();
    await expect.element(docs.getByText(/like a police report, repair estimate/)).toBeVisible();
    await expect
      .element(
        page.getByText("Photos and documents are optional. You can continue without adding any."),
      )
      .toBeVisible();
  });

  it("shows home’s hints on a home claim", async () => {
    await show([], draftView({ policy: homeOption, incidentType: "escape_of_water" }));
    await expect.element(page.getByText(/like a burst pipe or a forced lock/)).toBeVisible();
    await expect.element(page.getByText(/like a repair quote, receipts/)).toBeVisible();
  });

  it("a photo uploads to the claim and shows its thumbnail; a PDF row reads Uploaded", async () => {
    await show();
    await userEvent.upload(photosInput(), jpeg());
    const photos = page.getByRole("region", { name: "Damage photos" });
    await expect.element(photos.getByRole("img", { name: "Photo 1" })).toBeVisible();
    await expect.element(photos.getByText("1 of 10")).toBeVisible();
    expect(upload.uploadFile.mock.calls[0]![1]).toEqual({
      kind: "claim_photo",
      parentId: draftView().id,
    });

    await userEvent.upload(pdfInput(), pdf());
    const docs = page.getByRole("region", { name: "Documents" });
    // Once stored, a PDF is named for its place and the claim (Damion, 1 Dec 2026)
    await expect.element(docs.getByText("Document_1_KRB-C-04821")).toBeVisible();
    await expect.element(docs.getByText(/Uploaded/)).toBeVisible();
  });

  it("shows progress while a file uploads", async () => {
    let finish: () => void = () => {};
    upload.uploadFile.mockImplementationOnce(
      (_file, _target, _deps, onProgress) =>
        new Promise((resolve) => {
          onProgress?.(0.45);
          finish = () => {
            const row = stored("claim_document");
            serverFiles.push(row);
            resolve({ fileId: row.id, status: "ready", message: null });
          };
        }),
    );
    await show();
    await userEvent.upload(pdfInput(), pdf("repair-estimate.pdf"));
    await expect.element(page.getByText(/Uploading 45%/)).toBeVisible();
    await expect
      .element(page.getByRole("progressbar", { name: "Uploading repair-estimate.pdf" }))
      .toBeVisible();
    finish();
    await expect.element(page.getByText(/Uploaded/)).toBeVisible();
  });

  it("a refused photo shows the message and can be dismissed", async () => {
    upload.uploadFile.mockImplementationOnce(async () => {
      const row = stored("claim_photo", "rejected");
      serverFiles.push(row);
      return { fileId: row.id, status: "rejected", message: "That file isn’t a photo." };
    });
    await show();
    await userEvent.upload(photosInput(), jpeg("setup.jpg"));
    await expect.element(page.getByText("That file isn’t a photo.")).toBeVisible();
    await page.getByRole("button", { name: "Dismiss setup.jpg" }).click();
    await expect.element(page.getByText("That file isn’t a photo.")).not.toBeInTheDocument();
    expect(fns.removeClaimFileFn).toHaveBeenCalledTimes(1);
  });

  it("a pending file from an earlier visit shows 'This upload didn’t finish' and Remove calls the server", async () => {
    const left = stored("claim_document", "pending");
    await show([left]);
    await expect.element(page.getByText("This upload didn’t finish")).toBeVisible();
    await page.getByRole("button", { name: "Remove Document_1_KRB-C-04821" }).click();
    expect(fns.removeClaimFileFn).toHaveBeenCalledWith({ data: { fileId: left.id } });
    await expect.element(page.getByText("This upload didn’t finish")).not.toBeInTheDocument();
  });

  it("removing an uploaded photo calls the server and frees its place", async () => {
    const photo = stored("claim_photo");
    await show([photo]);
    await page.getByRole("button", { name: "Remove photo 1" }).click();
    expect(fns.removeClaimFileFn).toHaveBeenCalledWith({ data: { fileId: photo.id } });
    await expect.element(page.getByText("0 of 10")).toBeVisible();
  });

  it("at 10 photos the photo button is disabled with the limit line; documents still work", async () => {
    await show(Array.from({ length: 10 }, () => stored("claim_photo")));
    await expect.element(page.getByText("10 of 10")).toBeVisible();
    await expect
      .element(page.getByText("You’ve added 10 photos, the most we can take."))
      .toBeVisible();
    expect(photosInput().disabled).toBe(true);
    expect(pdfInput().disabled).toBe(false);
  });

  it("picking 3 photos with 9 already uploads one and refuses two", async () => {
    await show(Array.from({ length: 9 }, () => stored("claim_photo")));
    await userEvent.upload(photosInput(), [jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]);
    await expect.element(page.getByText("10 of 10")).toBeVisible();
    expect(upload.uploadFile).toHaveBeenCalledTimes(1);
    await expect.element(page.getByText("This claim already has 10 photos.").first()).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Dismiss b.jpg" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Dismiss c.jpg" })).toBeVisible();
  });

  it("the server’s limit refusal from another tab shows on the tile and the counter stays at 10", async () => {
    const nine = Array.from({ length: 9 }, () => stored("claim_photo"));
    upload.uploadFile.mockRejectedValueOnce(new UploadError("This claim already has 10 photos."));
    await show(nine);
    // The other tab’s tenth photo is on the server by the time this page re-reads the list
    serverFiles.push(stored("claim_photo"));
    await userEvent.upload(photosInput(), jpeg("late.jpg"));
    await expect.element(page.getByText("This claim already has 10 photos.")).toBeVisible();
    await expect.element(page.getByText("10 of 10")).toBeVisible();
  });

  it("at 390px the drop zones say nothing about dragging, and the photo button reads Add photos", async () => {
    await page.viewport(390, 800);
    await show();
    await expect.element(page.getByText(/Drag photos here/)).not.toBeVisible();
    await expect.element(page.getByText("Add photos", { exact: true })).toBeVisible();
  });

  it("Continue to review and Save and exit hand over with the claim’s reference", async () => {
    const { onDone } = await show();
    await page.getByRole("button", { name: "Continue to review" }).click();
    expect(onDone).toHaveBeenLastCalledWith("details", draftView().reference);
    await page.getByRole("button", { name: "Save and exit" }).click();
    expect(onDone).toHaveBeenLastCalledWith("exit", draftView().reference);
  });

  it("Continue waits while a file is still uploading", async () => {
    upload.uploadFile.mockImplementationOnce(() => new Promise(() => {}));
    await show();
    await userEvent.upload(pdfInput(), pdf());
    await expect.element(page.getByRole("button", { name: "Continue to review" })).toBeDisabled();
  });
});

describe("DocumentsStep, from the checkpoint review", () => {
  it("a second batch finishing doesn't drop the first batch's upload still in progress", async () => {
    let finishFirst: () => void = () => {};
    upload.uploadFile.mockImplementationOnce(
      (_file, _target, _deps, onProgress) =>
        new Promise((resolve) => {
          onProgress?.(0.45);
          finishFirst = () => {
            const row = stored("claim_photo");
            serverFiles.push(row);
            resolve({ fileId: row.id, status: "ready", message: null });
          };
        }),
    );
    await show();
    await userEvent.upload(photosInput(), jpeg("slow.jpg"));
    await expect.element(page.getByText("Uploading 45%")).toBeVisible();
    await userEvent.upload(pdfInput(), pdf());
    await expect.element(page.getByText(/Uploaded/)).toBeVisible();
    // The first upload's tile is still uploading, and Continue still waits for it
    await expect.element(page.getByText("Uploading 45%")).toBeVisible();
    await expect.element(page.getByText("This upload didn’t finish")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Continue to review" })).toBeDisabled();
    finishFirst();
    await expect.element(page.getByRole("img", { name: "Photo 1" })).toBeVisible();
  });

  it("an upload that fails after its row exists shows one tile, not two", async () => {
    fns.claimUploadDeps.createUpload.mockImplementation(async () => {
      const row = stored("claim_document", "pending");
      serverFiles.push(row);
      return { ok: true, data: { fileId: row.id } };
    });
    upload.uploadFile.mockImplementationOnce(async (_file, _target, deps) => {
      await deps.createUpload({});
      throw new UploadError("The upload didn't finish. Please try again.");
    });
    await show();
    await userEvent.upload(pdfInput(), pdf("broken.pdf"));
    const docs = page.getByRole("region", { name: "Documents" });
    await vi.waitFor(() => expect(docs.getByRole("listitem").all()).toHaveLength(1));
    await expect.element(docs.getByText("1 of 5")).toBeVisible();
    await expect
      .element(docs.getByRole("button", { name: "Remove Document_1_KRB-C-04821" }))
      .toBeVisible();
  });

  it("a thumbnail that fails to load (its link expired) re-reads the files", async () => {
    await show([stored("claim_photo")]);
    const img = page.getByRole("img", { name: "Photo 1" }).element();
    img.dispatchEvent(new Event("error"));
    await vi.waitFor(() => expect(fns.listMyClaimFilesFn).toHaveBeenCalled());
  });

  it("says so when the files can't be re-read", async () => {
    await show();
    fns.listMyClaimFilesFn.mockRejectedValue(new Error("offline"));
    await userEvent.upload(pdfInput(), pdf());
    await expect
      .element(page.getByText("We couldn’t refresh your files. Reload the page to see them."))
      .toBeVisible();
  });

  it("a failed remove on a photo says so, and a double press sends one request", async () => {
    let fail: () => void = () => {};
    fns.removeClaimFileFn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          fail = () =>
            resolve({
              ok: false,
              error: { code: "VALIDATION", message: "Try again later.", fields: {} },
            });
        }),
    );
    await show([stored("claim_photo")]);
    const remove = page.getByRole("button", { name: "Remove photo 1" });
    await remove.click();
    await remove.click({ force: true });
    fail();
    await expect.element(page.getByText("Try again later.")).toBeVisible();
    expect(fns.removeClaimFileFn).toHaveBeenCalledTimes(1);
  });

  it("a document's remove button is at least 44px to tap", async () => {
    await show([stored("claim_document")]);
    const box = page
      .getByRole("button", { name: "Remove Document_1_KRB-C-04821" })
      .element()
      .getBoundingClientRect();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });
});

describe("DocumentsStep, from the final review", () => {
  it("a refresh that comes back after a new pick started keeps the new upload's tile", async () => {
    let release: () => void = () => {};
    await show([stored("claim_photo")]);
    fns.listMyClaimFilesFn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve([...serverFiles]);
        }),
    );
    // An expired thumbnail starts a refresh, which is still reading the list...
    page.getByRole("img", { name: "Photo 1" }).element().dispatchEvent(new Event("error"));
    await vi.waitFor(() => expect(fns.listMyClaimFilesFn).toHaveBeenCalled());
    // ...when the customer picks a PDF that's still uploading as the list comes back
    upload.uploadFile.mockImplementationOnce((_file, _target, _deps, onProgress) => {
      onProgress?.(0.3);
      return new Promise(() => {});
    });
    await userEvent.upload(pdfInput(), pdf("late.pdf"));
    await expect.element(page.getByText(/Uploading 30%/)).toBeVisible();
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(page.getByText(/Uploading 30%/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Continue to review" })).toBeDisabled();
  });
});

describe("DocumentsStep on a phone (Damion's manual check, 1 Dec 2026)", () => {
  it("fits a 390px screen without scrolling sideways, with photos and PDFs added", async () => {
    await page.viewport(390, 800);
    await show([stored("claim_photo"), stored("claim_photo"), stored("claim_document", "pending")]);
    await expect.element(page.getByText("Step 3 of 4")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});
