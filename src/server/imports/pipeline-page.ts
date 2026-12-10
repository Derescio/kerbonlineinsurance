import { encodeCursor, type PullCursor } from "./pipeline-cursor";

// The 6.13 rows page (decisions 8 and 9): each row flat, the dataset's columns in the registry's
// order, then five fields of the endpoint's own. Their underscore can't clash with a template
// column (datasets.test.ts keeps it so).

export interface PipelineRow {
  id: number;
  batchId: string;
  period: string;
  rowNumber: number;
  /** The batch's row count, so the stamp can tell its last row (row number `rowCount + 1`) */
  rowCount: number;
  data: Record<string, unknown>;
  /** UTC ISO at microseconds */
  updatedAt: string;
}

export function flattenRow(columns: readonly string[], row: PipelineRow): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const column of columns) flat[column] = row.data[column] ?? null;
  flat._row_id = row.id;
  flat._batch_id = row.batchId;
  flat._period = row.period;
  flat._row_number = row.rowNumber;
  flat._updated_at = row.updatedAt;
  return flat;
}

/** The same request moved on to `cursor`: ADF's pagination rule follows it (`AbsoluteUrl` → `$.next`) */
export function nextUrl(url: URL, cursor: PullCursor): string {
  const next = new URL(url);
  next.searchParams.delete("since");
  next.searchParams.set("cursor", encodeCursor(cursor));
  return next.toString();
}
