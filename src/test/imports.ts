import ExcelJS from "exceljs";

import { DATASETS } from "#/server/imports/datasets";
import type { ImportDataset } from "#/server/db/schema/values";

// Import files for the 6.12 tests: good November 2026 rows per dataset, as a workbook or a CSV.

export const SAMPLE_ROWS: Readonly<Record<ImportDataset, readonly (readonly unknown[])[]>> = {
  marketing_spend: [
    ["2026-11-02", "paid_search", "google", "brand_car", 184500, 92000, 3100],
    ["2026-11-09", "paid_social", "meta", "home_launch", 52000, 61000, 900],
  ],
  comparison_site_fees: [["2026-11-02", "gocompare", "car", 41000, 2300, 61, 4575000]],
  email_campaigns: [["2026-11-12", "black_friday", "home", 20000, 19650, 8200, 1100, 40, 15000]],
};

/** A workbook with a sheet per dataset given: its header, then the rows (the sample by default) */
export async function importWorkbook(
  sheets: Partial<Record<string, readonly (readonly unknown[])[]>> = SAMPLE_ROWS,
): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = book.addWorksheet(name);
    const spec = DATASETS[name as ImportDataset];
    sheet.addRow(spec ? [...spec.columns] : ["column"]);
    for (const row of rows ?? []) sheet.addRow([...row]);
  }
  return new Uint8Array(await book.xlsx.writeBuffer());
}

/** One dataset as a UTF-8 CSV (the sample rows by default) */
export function importCsv(
  dataset: ImportDataset,
  rows: readonly (readonly unknown[])[] = SAMPLE_ROWS[dataset],
): Uint8Array {
  const lines = [DATASETS[dataset].columns.join(","), ...rows.map((row) => row.join(","))];
  return new TextEncoder().encode(`${lines.join("\r\n")}\r\n`);
}
