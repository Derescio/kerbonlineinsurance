import { IMPORT_DATASETS, type ImportDataset } from "#/server/db/schema/values";

import { checkRow, DATASETS, matchHeaders, type Cell, type RowData } from "./datasets";
import type { ParsedSheet } from "./parse";

// The whole-file check (6.12, decisions 9–14 and 18): every row of every sheet, and the file is
// kept whole or rejected whole. Pure; the job (job.ts) stores what this returns.

export interface ImportProblem {
  /** The workbook tab; null for a CSV or a problem with the whole file */
  sheet: string | null;
  /** As in the sheet (the header is row 1); null for a problem with a sheet or the file */
  row: number | null;
  column: string | null;
  message: string;
}

export const MAX_ROWS = 20_000;
export const MAX_PROBLEMS = 50;

export interface CheckedBatch {
  dataset: ImportDataset;
  sheet: string | null;
  rows: { rowNumber: number; data: RowData }[];
}

export type CheckedFile =
  | { ok: true; batches: CheckedBatch[] }
  | { ok: false; problems: ImportProblem[]; total: number };

export const NO_ROWS = "This file has no rows to import";
export const TOO_MANY_ROWS = "This file has more than 20,000 rows. Split it by month.";

const fileProblem = (message: string): CheckedFile => ({
  ok: false,
  problems: [{ sheet: null, row: null, column: null, message }],
  total: 1,
});

function isDataset(name: string): name is ImportDataset {
  return (IMPORT_DATASETS as readonly string[]).includes(name);
}

/** One sheet's rows checked as `dataset`; header problems end the sheet's checks */
function checkSheet(
  parsed: ParsedSheet,
  dataset: ImportDataset,
  period: string,
  problems: ImportProblem[],
): CheckedBatch {
  const batch: CheckedBatch = { dataset, sheet: parsed.sheet, rows: [] };
  const headers = matchHeaders(dataset, parsed.headers);
  if (!headers.ok) {
    for (const p of headers.problems) problems.push({ sheet: parsed.sheet, row: 1, ...p });
    return batch;
  }
  const { uniqueBy } = DATASETS[dataset];
  const seen = new Map<string, number>();
  for (const { rowNumber, cells } of parsed.rows) {
    // Cells by the dataset's own column names, whatever case the header was in
    const byColumn: Record<string, Cell> = {};
    for (const [i, header] of parsed.headers.entries()) {
      byColumn[headers.order[i]!] = cells[header] ?? null;
    }
    const result = checkRow(dataset, byColumn, period);
    if (!result.ok) {
      for (const p of result.problems) problems.push({ sheet: parsed.sheet, row: rowNumber, ...p });
      continue;
    }
    const key = JSON.stringify(uniqueBy.map((column) => result.data[column]));
    const first = seen.get(key);
    if (first !== undefined) {
      problems.push({
        sheet: parsed.sheet,
        row: rowNumber,
        column: null,
        message: `This row repeats row ${first}`,
      });
      continue;
    }
    seen.set(key, rowNumber);
    batch.rows.push({ rowNumber, data: result.data });
  }
  return batch;
}

/**
 * Checks a parsed file for the upload's month (`YYYY-MM`). A workbook's sheets are named by their
 * dataset and header-only ones are skipped; a CSV is the dataset the uploader chose.
 */
export function checkFile(
  sheets: readonly ParsedSheet[],
  opts: { format: "xlsx" | "csv"; dataset: ImportDataset | null; period: string },
): CheckedFile {
  if (opts.format === "csv" && !opts.dataset) throw new Error("A CSV needs its dataset");
  const rowCount = sheets.reduce((n, s) => n + s.rows.length, 0);
  if (rowCount > MAX_ROWS) return fileProblem(TOO_MANY_ROWS);

  const problems: ImportProblem[] = [];
  const batches: CheckedBatch[] = [];
  for (const parsed of sheets) {
    let dataset: ImportDataset;
    if (opts.format === "csv") {
      dataset = opts.dataset!;
    } else if (parsed.sheet !== null && isDataset(parsed.sheet)) {
      dataset = parsed.sheet;
    } else {
      problems.push({
        sheet: parsed.sheet,
        row: null,
        column: null,
        message: `Unknown sheet '${parsed.sheet}'. Sheets must be named ${IMPORT_DATASETS.slice(0, -1).join(", ")} or ${IMPORT_DATASETS.at(-1)}`,
      });
      continue;
    }
    if (parsed.rows.length === 0) continue;
    const batch = checkSheet(parsed, dataset, opts.period, problems);
    if (batch.rows.length > 0) batches.push(batch);
  }

  if (problems.length > 0) {
    return { ok: false, problems: problems.slice(0, MAX_PROBLEMS), total: problems.length };
  }
  if (batches.length === 0) return fileProblem(NO_ROWS);
  return { ok: true, batches };
}
