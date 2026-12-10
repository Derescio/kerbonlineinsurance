import ExcelJS from "exceljs";
import { describe, expect, it } from "vite-plus/test";

import { checkFile } from "./check";
import { DATASETS } from "./datasets";
import { readCsv, readWorkbook } from "./parse";
import { csvTemplate, workbookTemplate } from "./templates";

// "Download template" (6.12, decision 15): header rows only, so an untouched template checks as
// "This file has no rows to import".

const NO_ROWS = {
  sheet: null,
  row: null,
  column: null,
  message: "This file has no rows to import",
};

describe("templates", () => {
  it("gives a workbook with every dataset's sheet that reads back as no rows", async () => {
    const bytes = await workbookTemplate();
    const sheets = await readWorkbook(bytes);
    expect(sheets.map((s) => [s.sheet, s.headers])).toEqual(
      Object.values(DATASETS).map((d) => [d.key, [...d.columns]]),
    );
    expect(checkFile(sheets, { format: "xlsx", dataset: null, period: "2026-11" })).toEqual({
      ok: false,
      problems: [NO_ROWS],
      total: 1,
    });
  });

  it("puts each column's help in a note on its header", async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await workbookTemplate()) as unknown as ArrayBuffer);
    const note = book.getWorksheet("marketing_spend")!.getCell("D1").note;
    const text = typeof note === "string" ? note : note?.texts?.map((t) => t.text).join("");
    expect(text).toBe(DATASETS.marketing_spend.help.spend_pence);
  });

  it("gives each dataset's CSV as its header line", async () => {
    expect(csvTemplate("email_campaigns")).toBe(
      "send_date,campaign,product,sent,delivered,opened,clicked,unsubscribed,cost_pence\r\n",
    );
    const sheet = await readCsv(new TextEncoder().encode(csvTemplate("comparison_site_fees")));
    expect(
      checkFile([sheet], { format: "csv", dataset: "comparison_site_fees", period: "2026-11" }),
    ).toEqual({ ok: false, problems: [NO_ROWS], total: 1 });
  });
});
