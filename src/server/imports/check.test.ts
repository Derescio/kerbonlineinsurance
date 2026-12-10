import { describe, expect, it } from "vite-plus/test";

import { checkFile, MAX_PROBLEMS, MAX_ROWS } from "./check";
import type { Cell } from "./datasets";
import type { ParsedSheet } from "./parse";

// The whole-file check (6.12, decisions 9–14 and 18): every sheet and row, kept whole or rejected.

const PERIOD = "2026-11";

const SPEND = ["week", "channel", "platform", "campaign", "spend_pence", "impressions", "clicks"];
const FEES = [
  "week",
  "site",
  "product",
  "appearances",
  "click_throughs",
  "sales_reported",
  "fee_pence",
];
const EMAIL = [
  "send_date",
  "campaign",
  "product",
  "sent",
  "delivered",
  "opened",
  "clicked",
  "unsubscribed",
  "cost_pence",
];

function sheet(name: string | null, headers: string[], rows: Cell[][]): ParsedSheet {
  return {
    sheet: name,
    headers,
    rows: rows.map((values, i) => ({
      rowNumber: i + 2,
      cells: Object.fromEntries(headers.map((h, j) => [h, values[j] ?? null])),
    })),
  };
}

const spendRow = (week = "2026-11-02", campaign = "brand_car"): Cell[] => [
  week,
  "paid_search",
  "google",
  campaign,
  184500,
  92000,
  3100,
];
const feeRow: Cell[] = ["2026-11-02", "gocompare", "car", 41000, 2300, 61, 4575000];
const emailRow: Cell[] = [
  "2026-11-12",
  "black_friday",
  "home",
  20000,
  19650,
  8200,
  1100,
  40,
  15000,
];

const xlsx = { format: "xlsx" as const, dataset: null, period: PERIOD };

describe("checkFile", () => {
  it("gives a three-sheet workbook three batches", () => {
    const result = checkFile(
      [
        sheet("marketing_spend", SPEND, [spendRow(), spendRow("2026-11-09")]),
        sheet("comparison_site_fees", FEES, [feeRow]),
        sheet("email_campaigns", EMAIL, [emailRow]),
      ],
      xlsx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.batches.map((b) => [b.dataset, b.sheet, b.rows.length])).toEqual([
      ["marketing_spend", "marketing_spend", 2],
      ["comparison_site_fees", "comparison_site_fees", 1],
      ["email_campaigns", "email_campaigns", 1],
    ]);
    expect(result.batches[0]!.rows[1]).toEqual({
      rowNumber: 3,
      data: {
        week: "2026-11-09",
        channel: "paid_search",
        platform: "google",
        campaign: "brand_car",
        spend_pence: 184500,
        impressions: 92000,
        clicks: 3100,
      },
    });
  });

  it("skips header-only sheets", () => {
    const result = checkFile(
      [
        sheet("marketing_spend", SPEND, [spendRow()]),
        sheet("comparison_site_fees", FEES, []),
        sheet("email_campaigns", EMAIL, []),
      ],
      xlsx,
    );
    expect(result.ok && result.batches.map((b) => b.dataset)).toEqual(["marketing_spend"]);
  });

  it("makes no rows at all a problem", () => {
    expect(
      checkFile([sheet("marketing_spend", SPEND, []), sheet("email_campaigns", EMAIL, [])], xlsx),
    ).toEqual({
      ok: false,
      problems: [
        { sheet: null, row: null, column: null, message: "This file has no rows to import" },
      ],
      total: 1,
    });
  });

  it("rejects the file for one bad row on any sheet, with sheet, row and column", () => {
    const bad = [...feeRow];
    bad[1] = "CTM";
    const result = checkFile(
      [
        sheet("marketing_spend", SPEND, [spendRow()]),
        sheet("comparison_site_fees", FEES, [feeRow, bad]),
      ],
      xlsx,
    );
    expect(result).toEqual({
      ok: false,
      problems: [
        {
          sheet: "comparison_site_fees",
          row: 3,
          column: "site",
          message:
            'site must be one of comparethemarket, gocompare, moneysupermarket, confused. Found "CTM"',
        },
      ],
      total: 1,
    });
  });

  it("rejects an unknown sheet", () => {
    const result = checkFile(
      [sheet("marketing_spend", SPEND, [spendRow()]), sheet("Sheet1", ["a"], [["x"]])],
      xlsx,
    );
    expect(result).toEqual({
      ok: false,
      problems: [
        {
          sheet: "Sheet1",
          row: null,
          column: null,
          message:
            "Unknown sheet 'Sheet1'. Sheets must be named marketing_spend, comparison_site_fees or email_campaigns",
        },
      ],
      total: 1,
    });
  });

  it("reports header problems on row 1", () => {
    const result = checkFile(
      [
        sheet(
          "marketing_spend",
          ["week", "channel", "platform", "campaign", "spend", "impressions", "clicks"],
          [spendRow()],
        ),
      ],
      xlsx,
    );
    expect(!result.ok && result.problems).toEqual([
      { sheet: "marketing_spend", row: 1, column: "spend", message: "Unknown column 'spend'" },
      {
        sheet: "marketing_spend",
        row: 1,
        column: "spend_pence",
        message: "Missing column 'spend_pence'",
      },
    ]);
  });

  it("makes a repeated key a problem on the second row", () => {
    const result = checkFile(
      [sheet("marketing_spend", SPEND, [spendRow(), spendRow("2026-11-09"), spendRow()])],
      xlsx,
    );
    expect(!result.ok && result.problems).toEqual([
      { sheet: "marketing_spend", row: 4, column: null, message: "This row repeats row 2" },
    ]);
  });

  it("keeps the first 50 problems and counts all of them", () => {
    const rows = Array.from({ length: 162 }, () => spendRow("2026-11-03"));
    const result = checkFile([sheet("marketing_spend", SPEND, rows)], xlsx);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toHaveLength(MAX_PROBLEMS);
    expect(result.problems[0]).toEqual({
      sheet: "marketing_spend",
      row: 2,
      column: "week",
      message: 'week must be a Monday. Found "2026-11-03"',
    });
    // Repeats are only looked for among rows that passed their own checks
    expect(result.total).toBe(162);
  });

  it("makes more than 20,000 rows one problem", () => {
    const rows = Array.from({ length: MAX_ROWS + 1 }, () => spendRow());
    expect(checkFile([sheet("marketing_spend", SPEND, rows)], xlsx)).toEqual({
      ok: false,
      problems: [
        {
          sheet: null,
          row: null,
          column: null,
          message: "This file has more than 20,000 rows. Split it by month.",
        },
      ],
      total: 1,
    });
  });

  it("checks a CSV as its chosen dataset", () => {
    const result = checkFile([sheet(null, EMAIL, [emailRow])], {
      format: "csv",
      dataset: "email_campaigns",
      period: PERIOD,
    });
    expect(result.ok && result.batches.map((b) => [b.dataset, b.sheet])).toEqual([
      ["email_campaigns", null],
    ]);
    const wrong = checkFile([sheet(null, EMAIL, [emailRow])], {
      format: "csv",
      dataset: "marketing_spend",
      period: PERIOD,
    });
    expect(wrong.ok).toBe(false);
  });
});
