import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import {
  emptyPage,
  firstPage,
  importedDetail,
  NOW,
  problems,
  rejectedDetail,
} from "./imports.fixtures";
import { ImportsPage } from "./ImportsPage";
import { NoImportAccess } from "./NoImportAccess";
import type { ImportPage, ImportSearch } from "./types";

// The imports page (6.12; frames 393:20587 to 393:27288)

const actions = {
  get: vi.fn(),
  readyFor: vi.fn(),
  withdraw: vi.fn(),
  fileUrl: vi.fn(),
  upload: vi.fn(),
};
const onNavigate = vi.fn();
const onChanged = vi.fn();

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockReset();
  actions.readyFor.mockResolvedValue([]);
  onNavigate.mockReset();
  onChanged.mockReset();
});

async function show({
  importPage = firstPage,
  search = {},
  width = 1440,
}: { importPage?: ImportPage; search?: ImportSearch; width?: number } = {}) {
  await page.viewport(width, 900);
  return renderWithRouter(
    <ImportsPage
      search={search}
      page={importPage}
      actions={actions}
      now={NOW}
      onNavigate={onNavigate}
      onChanged={onChanged}
    />,
    "/staff/imports",
  );
}

const csvFile = new File(["send_date,campaign\r\n"], "email-nov.csv", { type: "text/csv" });
const bookFile = new File([new Uint8Array([0x50, 0x4b, 3, 4])], "kerb-marketing-2026-11-v3.xlsx", {
  type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
});

async function openUpload() {
  await page.getByRole("button", { name: "Upload file" }).click();
  return page.getByRole("dialog", { name: "Upload a file" });
}

describe("the list", () => {
  it("shows each upload with its dataset lines", async () => {
    await show();
    await expect.element(page.getByRole("heading", { name: "Imports", level: 1 })).toBeVisible();
    await expect
      .element(
        page.getByText(
          "Upload marketing numbers for the data pipeline. Each file covers one month.",
        ),
      )
      .toBeVisible();
    const accepted = page.getByRole("rowgroup", { name: /kerb-marketing-2026-11\.xlsx/ });
    await expect.element(accepted.getByText("November 2026")).toBeVisible();
    await expect.element(accepted.getByText("Nadia Brooks · 5 Dec, 11:20")).toBeVisible();
    await expect.element(accepted.getByText("Accepted")).toBeVisible();
    await expect.element(accepted.getByText("Comparison site fees")).toBeVisible();
    await expect.element(accepted.getByText("comparison_site_fees")).toBeVisible();
    await expect.element(accepted.getByText("48 rows")).toBeVisible();
  });

  it("says when the pipeline collected a line, or that it's waiting", async () => {
    await show();
    const accepted = page.getByRole("rowgroup", { name: /kerb-marketing-2026-11\.xlsx/ });
    expect(accepted.getByText("Collected 6 Dec, 02:00").elements()).toHaveLength(2);
    await expect.element(accepted.getByText("Waiting for the pipeline")).toBeVisible();
  });

  it("says what replaced a line, and who withdrew one", async () => {
    await show();
    await expect.element(page.getByText("by the 5 Dec upload")).toBeVisible();
    await expect.element(page.getByText("7 Nov by Rosa Alvarez")).toBeVisible();
  });

  it("offers View problems on a rejected upload", async () => {
    actions.get.mockResolvedValue(rejectedDetail);
    await show();
    await expect.element(page.getByText("Rejected · 3 problems")).toBeVisible();
    await page.getByRole("button", { name: "View problems" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Problems in kerb-marketing-2026-11-v2.xlsx",
    });
    await expect.element(dialog.getByText(problems[1]!.message)).toBeVisible();
    expect(actions.get).toHaveBeenCalledWith("u-rejected");
  });

  it("shows a checking upload", async () => {
    await show();
    await expect.element(page.getByText("Checking…")).toBeVisible();
  });

  it("changes the search when the dataset filter changes", async () => {
    await show();
    await page.getByLabelText("Dataset").selectOptions("comparison_site_fees");
    expect(onNavigate).toHaveBeenCalledWith({ dataset: "comparison_site_fees" });
  });

  it("pages to older uploads", async () => {
    await show();
    await page.getByRole("button", { name: "Older" }).click();
    expect(onNavigate).toHaveBeenCalledWith({ cursor: "2026-11-04T15:32:00.000Z~u-october" });
  });

  it("offers Withdraw only on ready lines", async () => {
    await show();
    await page
      .getByRole("button", { name: "Actions for Marketing spend, November 2026, 5 Dec upload" })
      .click();
    await expect.element(page.getByRole("button", { name: "Withdraw" })).toBeVisible();
    await expect
      .element(page.getByRole("listitem").getByRole("button", { name: "Download original" }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await page
      .getByRole("button", { name: "Actions for Marketing spend, November 2026, 2 Dec upload" })
      .click();
    await expect
      .element(page.getByRole("listitem").getByRole("button", { name: "Download original" }))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
  });

  it("offers the templates", async () => {
    await show();
    await page.getByRole("button", { name: "Download template" }).click();
    await expect
      .element(page.getByRole("link", { name: "Workbook, all datasets (.xlsx)" }))
      .toHaveAttribute("href", "/api/staff/imports/template");
    await expect
      .element(page.getByRole("link", { name: "Email campaigns (.csv)" }))
      .toHaveAttribute("href", "/api/staff/imports/template?dataset=email_campaigns");
  });

  it("says when there are no uploads yet", async () => {
    await show({ importPage: emptyPage });
    await expect.element(page.getByText("No uploads yet")).toBeVisible();
    await expect
      .element(page.getByText("Download the template, fill in a month, then upload it here."))
      .toBeVisible();
  });

  it("keeps each upload's header row a table row, its cells lined up with the columns", async () => {
    await show();
    const group = page.getByRole("rowgroup", { name: /kerb-marketing-2026-11\.xlsx/ });
    const header = group.element().querySelector("tr")!;
    for (const cell of header.children) {
      expect(getComputedStyle(cell).display).toBe("table-cell");
    }
    const table = group.element().closest("table")!;
    const line = group.element().querySelectorAll("tr")[1]!;
    // The header row ends where the dataset lines do, so no white gap sits on its right
    expect(header.getBoundingClientRect().right).toBe(line.getBoundingClientRect().right);
    expect(header.getBoundingClientRect().right).toBe(table.getBoundingClientRect().right);
  });

  it("keeps the collection icon beside its words", async () => {
    await show();
    const waiting = page
      .getByText("Waiting for the pipeline")
      .element()
      .closest(".imports__collection")!;
    expect(getComputedStyle(waiting).flexWrap).toBe("nowrap");
  });

  it("stacks each line on a phone", async () => {
    await show({ width: 390 });
    await expect.element(page.getByText("Waiting for the pipeline")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});

describe("withdraw", () => {
  it("confirms, withdraws and says so", async () => {
    actions.withdraw.mockResolvedValue({ ok: true });
    await show();
    await page
      .getByRole("button", { name: "Actions for Marketing spend, November 2026, 5 Dec upload" })
      .click();
    await page.getByRole("button", { name: "Withdraw" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Withdraw marketing spend for November 2026?",
    });
    await expect
      .element(
        dialog.getByText(
          "The 52 rows will be removed from the pipeline at its next run. To put data back, upload the month again.",
        ),
      )
      .toBeVisible();
    await dialog.getByRole("button", { name: "Withdraw" }).click();
    expect(actions.withdraw).toHaveBeenCalledWith("b-spend", "2026-12-05T11:20:01.000Z");
    await expect.element(page.getByText("Withdrawn: marketing spend, November 2026")).toBeVisible();
    expect(onChanged).toHaveBeenCalled();
  });

  it("says when the batch changed meanwhile", async () => {
    actions.withdraw.mockResolvedValue({
      ok: false,
      message: "This batch has changed. Refresh to see it.",
    });
    await show();
    await page
      .getByRole("button", { name: "Actions for Marketing spend, November 2026, 5 Dec upload" })
      .click();
    await page.getByRole("button", { name: "Withdraw" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Withdraw marketing spend for November 2026?",
    });
    await dialog.getByRole("button", { name: "Withdraw" }).click();
    await expect
      .element(dialog.getByText("This batch has changed. Refresh to see it."))
      .toBeVisible();
    // The list is read again, so the next try sends what the batch is now
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("a rejected upload's original", () => {
  it("can be downloaded from its row", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    actions.fileUrl.mockResolvedValue("https://r2.example/original.xlsx");
    await show();
    const rejected = page.getByRole("rowgroup", { name: /kerb-marketing-2026-11-v2\.xlsx/ });
    await rejected.getByRole("button", { name: "Download original" }).click();
    expect(actions.fileUrl).toHaveBeenCalledWith("f-rejected");
    await expect.poll(() => open.mock.calls.length).toBe(1);
    open.mockRestore();
  });
});

describe("the upload dialog", () => {
  it("says the upload didn't finish when a server call fails", async () => {
    actions.upload.mockRejectedValue(new Error("Network error"));
    await show();
    const dialog = await openUpload();
    await dialog.getByLabelText("File").upload(bookFile);
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect
      .element(dialog.getByLabelText("File"))
      .toHaveAccessibleDescription("The upload didn't finish. Please try again.");
  });

  it("asks which dataset a CSV holds", async () => {
    await show();
    const dialog = await openUpload();
    await expect.element(dialog.getByLabelText("Month")).toHaveValue("2026-11");
    await expect.element(dialog.getByLabelText("Which dataset is this?")).not.toBeInTheDocument();
    await dialog.getByLabelText("File").upload(csvFile);
    await expect.element(dialog.getByLabelText("Which dataset is this?")).toBeVisible();
  });

  it("warns about the month's data and asks to replace it", async () => {
    actions.readyFor.mockResolvedValue([
      { dataset: "marketing_spend", rows: 52, uploadedAt: "2026-12-05T11:20:00.000Z" },
      { dataset: "comparison_site_fees", rows: 48, uploadedAt: "2026-12-05T11:20:00.000Z" },
    ]);
    await show();
    const dialog = await openUpload();
    await dialog.getByLabelText("File").upload(bookFile);
    await expect
      .element(
        dialog.getByText(
          "November 2026 already has data. This file replaces any of these it contains:",
        ),
      )
      .toBeVisible();
    await expect.element(dialog.getByText("Marketing spend · 52 rows · 5 Dec")).toBeVisible();
    await expect
      .element(dialog.getByText("Nothing is replaced unless the file passes every check."))
      .toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Upload and replace" })).toBeVisible();
    expect(actions.readyFor).toHaveBeenLastCalledWith("2026-11", undefined);
  });

  it("checks the file until it's imported", async () => {
    actions.upload.mockResolvedValue({ uploadId: "u-new" });
    actions.get
      .mockResolvedValueOnce({ ...importedDetail, status: "checking", batches: [] })
      .mockResolvedValue(importedDetail);
    await show();
    const dialog = await openUpload();
    await dialog.getByLabelText("File").upload(bookFile);
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect.element(dialog.getByText("Checking every row…")).toBeVisible();
    await expect
      .element(dialog.getByText("Imported for November 2026"), { timeout: 6000 })
      .toBeVisible();
    await expect.element(dialog.getByText("Comparison site fees · 48 rows")).toBeVisible();
    await expect
      .element(dialog.getByText("The pipeline will collect these on its next run."))
      .toBeVisible();
    expect(actions.upload).toHaveBeenCalledWith(bookFile, "2026-11", null, expect.any(Function));
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows the problems of a rejected file and the rest's count", async () => {
    actions.upload.mockResolvedValue({ uploadId: "u-rejected" });
    actions.get.mockResolvedValue({ ...rejectedDetail, problemTotal: 115 });
    await show();
    const dialog = await openUpload();
    await dialog.getByLabelText("File").upload(bookFile);
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect
      .element(dialog.getByText("We couldn’t import this file. Nothing was stored."))
      .toBeVisible();
    await expect.element(dialog.getByText(problems[2]!.message)).toBeVisible();
    await expect
      .element(
        dialog.getByText("and 112 more problems. Fix these and upload again to see the rest."),
      )
      .toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Upload another file" })).toBeVisible();
  });

  it("offers Try again when the file couldn’t be checked", async () => {
    actions.upload.mockResolvedValue({ uploadId: "u-x" });
    actions.get.mockResolvedValue({ ...rejectedDetail, status: "couldnt_check", problems: [] });
    await show();
    const dialog = await openUpload();
    await dialog.getByLabelText("File").upload(bookFile);
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect
      .element(dialog.getByText("We couldn’t check this file. Please try again."))
      .toBeVisible();
    await dialog.getByRole("button", { name: "Try again" }).click();
    await expect.element(dialog.getByLabelText("File")).toBeVisible();
  });

  it("says when the file isn't a spreadsheet", async () => {
    await show();
    const dialog = await openUpload();
    await dialog
      .getByLabelText("File")
      .upload(new File(["%PDF"], "statement.pdf", { type: "application/pdf" }));
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect
      .element(dialog.getByLabelText("File"))
      .toHaveAccessibleDescription("That file isn’t an .xlsx workbook or a UTF-8 CSV.");
    expect(actions.upload).not.toHaveBeenCalled();
  });
});

describe("no access", () => {
  it("says so", async () => {
    await renderWithRouter(<NoImportAccess />, "/staff/imports");
    await expect.element(page.getByText("You don’t have access to imports.")).toBeVisible();
  });
});
