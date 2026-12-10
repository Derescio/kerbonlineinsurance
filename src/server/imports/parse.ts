import ExcelJS from "exceljs";

import type { Cell } from "./datasets";

// Reading an uploaded import file (6.12, decisions 9–12) into sheets of cells keyed by header, with
// row numbers as the uploader sees them (the header is row 1). Fully blank rows are dropped. A
// workbook's cells keep their type (number, date, text); a formula gives the value Excel saved. A
// CSV's cells are all text, read by the small RFC 4180 reader below rather than exceljs's, which
// needs a Node stream and converts values itself: the checks in datasets.ts read digits and dates
// from text, so a CSV and a workbook holding the same rows store the same data.

export interface ParsedSheet {
  /** The workbook tab; null for a CSV */
  sheet: string | null;
  headers: string[];
  rows: { rowNumber: number; cells: Record<string, Cell> }[];
}

/** The file can't be read at all; the message is shown to the uploader as a problem */
export class UnreadableFile extends Error {
  override name = "UnreadableFile";
}

function blank(cell: Cell): boolean {
  return cell === null || (typeof cell === "string" && cell.trim() === "");
}

/** An exceljs cell value as a Cell: a formula's saved result, rich text and links as their text */
function toCell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string") return value;
  if (value instanceof Date) return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("result" in v || "formula" in v || "sharedFormula" in v) return toCell(v.result);
    if (Array.isArray(v.richText)) {
      return (v.richText as { text?: string }[]).map((part) => part.text ?? "").join("");
    }
    if ("text" in v) return toCell(v.text);
    if ("error" in v) return String(v.error);
    // Anything else (a shape exceljs adds later) reads as empty, so its column says what it needs
    return null;
  }
  return typeof value === "bigint" ? Number(value) : null;
}

/** Headers without the empty cells after the last one */
function trimHeaders(cells: Cell[]): string[] {
  const headers = cells.map((cell) =>
    cell === null ? "" : String(cell instanceof Date ? cell.toISOString() : cell),
  );
  while (headers.length > 0 && headers.at(-1)!.trim() === "") headers.pop();
  return headers;
}

function rowOf(headers: readonly string[], values: readonly Cell[]): Record<string, Cell> | null {
  const cells: Record<string, Cell> = {};
  let any = false;
  for (const [i, header] of headers.entries()) {
    const cell = values[i] ?? null;
    if (!blank(cell)) any = true;
    // A repeated header keeps its first column; matchHeaders reports the repeat
    if (!(header in cells)) cells[header] = cell;
  }
  return any ? cells : null;
}

export async function readWorkbook(bytes: Uint8Array): Promise<ParsedSheet[]> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    throw new UnreadableFile("We couldn’t read this workbook. Save it as .xlsx and try again.");
  }
  return book.worksheets.map((sheet) => {
    // The header row's cells that hold something: a formatted but empty cell far to the right
    // (which widens Excel's used range to thousands of columns) isn't walked on every row
    const headerCells: Cell[] = [];
    sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, column) => {
      headerCells[column - 1] = toCell(cell.value);
    });
    const headers = trimHeaders(Array.from(headerCells, (cell) => cell ?? null));
    const valuesOf = (row: ExcelJS.Row): Cell[] =>
      Array.from({ length: headers.length }, (_, i) => toCell(row.getCell(i + 1).value));
    const rows: ParsedSheet["rows"] = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const cells = rowOf(headers, valuesOf(row));
      if (cells) rows.push({ rowNumber, cells });
    });
    return { sheet: sheet.name, headers, rows };
  });
}

/** RFC 4180: commas, double-quoted fields with "" for a quote, CRLF or LF line ends */
function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === ",") {
      record.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

export async function readCsv(bytes: Uint8Array): Promise<ParsedSheet> {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new UnreadableFile("This CSV isn’t UTF-8. Save it as “CSV UTF-8” and try again.");
  }
  if (text.startsWith("﻿")) text = text.slice(1);
  const [head = [], ...body] = csvRecords(text);
  const headers = trimHeaders(head);
  const rows: ParsedSheet["rows"] = [];
  for (const [i, values] of body.entries()) {
    const cells = rowOf(headers, values);
    if (cells) rows.push({ rowNumber: i + 2, cells });
  }
  return { sheet: null, headers, rows };
}
