import ExcelJS from "exceljs";

import { DATASETS, type RowData } from "#/server/imports/datasets";
import { IMPORT_DATASETS, type ImportDataset } from "#/server/db/schema/values";

import type { MarketingRows } from "./generate.ts";

// The files (6.14, decision 24): one workbook per month with a sheet per dataset (named by its key,
// header row in the registry's order, as 6.12's template), and the same months as one CSV per
// dataset. A row's month is its week's or send date's. Byte-identical for the same rows.

export interface MarketingFile {
  path: string;
  bytes: Uint8Array;
}

const monthOf = (dataset: ImportDataset, row: RowData) =>
  String(row[DATASETS[dataset].monthBy]).slice(0, 7);

const cellOf = (value: RowData[string]) => (value === null || value === undefined ? null : value);

function csvText(dataset: ImportDataset, rows: readonly RowData[]): string {
  const columns = DATASETS[dataset].columns;
  const lines = [columns.join(",")];
  for (const row of rows) lines.push(columns.map((c) => String(row[c] ?? "")).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

async function workbook(month: string, sheets: [ImportDataset, RowData[]][]): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const at = new Date(`${month}-01T00:00:00Z`);
  book.creator = "Kerb";
  book.created = at;
  book.modified = at;
  for (const [dataset, rows] of sheets) {
    const columns = DATASETS[dataset].columns;
    const sheet = book.addWorksheet(dataset);
    sheet.addRow([...columns]).font = { bold: true };
    for (const row of rows) sheet.addRow(columns.map((c) => cellOf(row[c])));
  }
  return fixZipTimes(new Uint8Array(await book.xlsx.writeBuffer()));
}

/**
 * Sets every zip entry's modified time to 1 Jan 1980 (exceljs stamps the time of writing), in the
 * central directory and each local header. Neither is covered by the entries' CRCs.
 */
export function fixZipTimes(zip: Uint8Array): Uint8Array {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("marketing files: not a zip");
  const entries = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (let i = 0; i < entries; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("marketing files: bad zip entry");
    view.setUint16(at + 12, 0, true);
    view.setUint16(at + 14, DOS_DATE, true);
    const local = view.getUint32(at + 42, true);
    view.setUint16(local + 10, 0, true);
    view.setUint16(local + 12, DOS_DATE, true);
    at +=
      46 +
      view.getUint16(at + 28, true) +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
  }
  return zip;
}

export async function marketingFiles(rows: MarketingRows): Promise<MarketingFile[]> {
  const months = new Map<string, Map<ImportDataset, RowData[]>>();
  for (const dataset of IMPORT_DATASETS) {
    for (const row of rows[dataset]) {
      const month = monthOf(dataset, row);
      const byDataset = months.get(month) ?? new Map<ImportDataset, RowData[]>();
      byDataset.set(dataset, [...(byDataset.get(dataset) ?? []), row]);
      months.set(month, byDataset);
    }
  }
  const files: MarketingFile[] = [];
  const encoder = new TextEncoder();
  for (const month of [...months.keys()].sort()) {
    const byDataset = months.get(month)!;
    const sheets = IMPORT_DATASETS.filter((d) => byDataset.has(d)).map(
      (d) => [d, byDataset.get(d)!] as [ImportDataset, RowData[]],
    );
    files.push({ path: `kerb-marketing-${month}.xlsx`, bytes: await workbook(month, sheets) });
    for (const [dataset, sheetRows] of sheets) {
      files.push({
        path: `csv/${dataset}-${month}.csv`,
        bytes: encoder.encode(csvText(dataset, sheetRows)),
      });
    }
  }
  return files;
}
