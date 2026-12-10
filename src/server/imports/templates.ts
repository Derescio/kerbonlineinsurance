import ExcelJS from "exceljs";

import { IMPORT_DATASETS, type ImportDataset } from "#/server/db/schema/values";

import { DATASETS } from "./datasets";

// "Download template" (6.12, decision 15): header rows only, never an example row, which would be
// imported if left in. Each workbook header carries its column's rule as a note.

export async function workbookTemplate(): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  book.creator = "Kerb";
  for (const key of IMPORT_DATASETS) {
    const spec = DATASETS[key];
    const sheet = book.addWorksheet(key);
    const header = sheet.addRow([...spec.columns]);
    header.font = { bold: true };
    for (const [i, column] of spec.columns.entries()) {
      header.getCell(i + 1).note = spec.help[column] ?? column;
      sheet.getColumn(i + 1).width = Math.max(14, column.length + 4);
    }
    sheet.views = [{ state: "frozen", ySplit: 1 }];
  }
  return new Uint8Array(await book.xlsx.writeBuffer());
}

export function csvTemplate(dataset: ImportDataset): string {
  return `${DATASETS[dataset].columns.join(",")}\r\n`;
}
