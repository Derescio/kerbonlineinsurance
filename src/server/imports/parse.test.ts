import ExcelJS from "exceljs";
import { describe, expect, it } from "vite-plus/test";

import { checkRow } from "./datasets";
import { readCsv, readWorkbook } from "./parse";

// Reading an uploaded file (6.12, decisions 9–12): cells by header, row numbers as in the sheet,
// a formula's saved value, blank rows dropped. Checking is datasets.ts's and check.ts's.

const SPEND_HEADERS = [
  "week",
  "channel",
  "platform",
  "campaign",
  "spend_pence",
  "impressions",
  "clicks",
];

async function workbook(
  sheets: Record<string, unknown[][]>,
  edit?: (book: ExcelJS.Workbook) => void,
): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = book.addWorksheet(name);
    for (const row of rows) sheet.addRow(row);
  }
  edit?.(book);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("readWorkbook", () => {
  it("gives one sheet per tab with cells by header and sheet row numbers", async () => {
    const bytes = await workbook({
      marketing_spend: [
        SPEND_HEADERS,
        ["2026-11-02", "paid_search", "google", "brand_car", 184500, 92000, 3100],
      ],
      email_campaigns: [["send_date"]],
    });
    const sheets = await readWorkbook(bytes);
    expect(sheets.map((s) => s.sheet)).toEqual(["marketing_spend", "email_campaigns"]);
    expect(sheets[0]).toEqual({
      sheet: "marketing_spend",
      headers: SPEND_HEADERS,
      rows: [
        {
          rowNumber: 2,
          cells: {
            week: "2026-11-02",
            channel: "paid_search",
            platform: "google",
            campaign: "brand_car",
            spend_pence: 184500,
            impressions: 92000,
            clicks: 3100,
          },
        },
      ],
    });
    expect(sheets[1]!.rows).toEqual([]);
  });

  it("gives a formula cell's saved value", async () => {
    const bytes = await workbook(
      {
        marketing_spend: [
          SPEND_HEADERS,
          ["2026-11-02", "paid_search", "google", "brand_car", 0, 92000, 3100],
        ],
      },
      (book) => {
        book.getWorksheet("marketing_spend")!.getCell("E2").value = {
          formula: "1000+500",
          result: 1500,
        };
      },
    );
    const [sheet] = await readWorkbook(bytes);
    expect(sheet!.rows[0]!.cells.spend_pence).toBe(1500);
  });

  it("ignores a trailing blank row and keeps row numbers after a gap", async () => {
    const bytes = await workbook({
      marketing_spend: [
        SPEND_HEADERS,
        ["2026-11-02", "paid_search", "google", "brand_car", 1, 2, 1],
        [],
        ["2026-11-09", "paid_search", "google", "brand_car", 1, 2, 1],
        [null, null, null, null, null, null],
      ],
    });
    const [sheet] = await readWorkbook(bytes);
    expect(sheet!.rows.map((r) => r.rowNumber)).toEqual([2, 4]);
  });

  it("reads a sheet with one formatted cell far to the right without walking every column", async () => {
    const rows = Array.from({ length: 4000 }, () => [
      "2026-11-02",
      "paid_search",
      "google",
      "brand_car",
      1,
      2,
      1,
    ]);
    const bytes = await workbook({ marketing_spend: [SPEND_HEADERS, ...rows] }, (book) => {
      // A whole-row format or a stray styled cell makes Excel's used range 3,000 columns wide
      book.getWorksheet("marketing_spend")!.getCell(1, 3000).style = { font: { bold: true } };
    });
    const started = performance.now();
    const [sheet] = await readWorkbook(bytes);
    const readMs = performance.now() - started;
    expect(sheet!.headers).toEqual(SPEND_HEADERS);
    expect(sheet!.rows).toHaveLength(4000);
    expect(readMs).toBeLessThan(1500);
  });

  it("reads an Excel date cell so checkRow takes it as the same day", async () => {
    const bytes = await workbook({
      marketing_spend: [
        SPEND_HEADERS,
        [new Date(Date.UTC(2026, 10, 2)), "paid_search", "google", "brand_car", 1, 2, 1],
      ],
    });
    const [sheet] = await readWorkbook(bytes);
    const result = checkRow("marketing_spend", sheet!.rows[0]!.cells, "2026-11");
    expect(result.ok && result.data.week).toBe("2026-11-02");
  });
});

describe("readCsv", () => {
  const text =
    "week,channel,platform,campaign,spend_pence,impressions,clicks\r\n" +
    "2026-11-02,paid_search,google,brand_car,184500,92000,3100\r\n" +
    '2026-11-09,paid_social,meta,"spend, with comma",1,2,1\r\n' +
    "\r\n";

  it("gives the same cells as text, with sheet null", async () => {
    const sheet = await readCsv(utf8(text));
    expect(sheet.sheet).toBeNull();
    expect(sheet.headers).toEqual(SPEND_HEADERS);
    expect(sheet.rows).toEqual([
      {
        rowNumber: 2,
        cells: {
          week: "2026-11-02",
          channel: "paid_search",
          platform: "google",
          campaign: "brand_car",
          spend_pence: "184500",
          impressions: "92000",
          clicks: "3100",
        },
      },
      {
        rowNumber: 3,
        cells: {
          week: "2026-11-09",
          channel: "paid_social",
          platform: "meta",
          campaign: "spend, with comma",
          spend_pence: "1",
          impressions: "2",
          clicks: "1",
        },
      },
    ]);
  });

  it("ignores a byte order mark", async () => {
    const withBom = await readCsv(utf8(`﻿${text}`));
    expect(withBom.headers).toEqual(SPEND_HEADERS);
  });

  it("stores the same data as the workbook once checked", async () => {
    const book = await readWorkbook(
      await workbook({
        marketing_spend: [
          SPEND_HEADERS,
          ["2026-11-02", "paid_search", "google", "brand_car", 184500, 92000, 3100],
        ],
      }),
    );
    const csv = await readCsv(utf8(text));
    expect(checkRow("marketing_spend", csv.rows[0]!.cells, "2026-11")).toEqual(
      checkRow("marketing_spend", book[0]!.rows[0]!.cells, "2026-11"),
    );
  });
});
