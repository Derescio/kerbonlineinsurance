import { and, inArray, isNull, sql, type SQL } from "drizzle-orm";

import { getDb, type Db } from "#/server/db/client";
import { importBatches, importPulls } from "#/server/db/schema";
import type { ImportDataset } from "#/server/db/schema/values";
import type { PipelineRow } from "#/server/imports/pipeline-page";

// The 6.13 import endpoint's reads and writes (decisions 7, 12, 14 and 16). Pages are keyset reads
// on (updated_at, id), the indexes 0038 made. Times leave as UTC text at microseconds and come back
// in a cursor as the same text, compared as timestamptz, so paging never loses precision. Each read
// returns up to `limit + 1` rows: the extra one only tells the caller there's more.

/** The app's database, for the endpoint's handler (src/server/imports can't reach db/client) */
export function pipelineDb(): Db {
  return getDb();
}

/** Where a page starts: strictly after this (updated_at, id); the id a row's number or a batch's uuid */
export interface Position {
  t: string;
  i: number | string;
}

interface PageQuery {
  after: Position | null;
  /** Used when there's no `after`: rows at or after this time (the caller subtracts the overlap) */
  from: Date | null;
  limit: number;
}

const micros = (column: SQL) =>
  sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function startsAt(updatedAt: SQL, id: SQL, q: PageQuery): SQL {
  if (q.after) {
    const after =
      typeof q.after.i === "number" ? sql`${q.after.i}::bigint` : sql`${q.after.i}::uuid`;
    return sql`(${updatedAt}, ${id}) > (${q.after.t}::timestamptz, ${after})`;
  }
  if (q.from) return sql`${updatedAt} >= ${q.from.toISOString()}::timestamptz`;
  return sql`true`;
}

export async function readRowsPage(
  db: Db,
  q: PageQuery & { dataset: ImportDataset },
): Promise<PipelineRow[]> {
  const result = await db.execute(sql`
    select r.id, r.batch_id, b.period, r.row_number, b.row_count, r.data,
      ${micros(sql`r.updated_at`)} as updated_at
    from import_rows r
    join import_batches b on b.id = r.batch_id
    where b.status = 'ready' and b.dataset = ${q.dataset}
      and ${startsAt(sql`r.updated_at`, sql`r.id`, q)}
    order by r.updated_at, r.id
    limit ${q.limit + 1}
  `);
  return (result.rows as Record<string, unknown>[]).map((row) => ({
    id: Number(row.id),
    batchId: row.batch_id as string,
    period: row.period as string,
    rowNumber: Number(row.row_number),
    rowCount: Number(row.row_count),
    data: row.data as Record<string, unknown>,
    updatedAt: row.updated_at as string,
  }));
}

export interface PipelineWithdrawal {
  id: string;
  dataset: string;
  period: string;
  status: "withdrawn" | "superseded";
  updatedAt: string;
}

export async function readWithdrawalsPage(db: Db, q: PageQuery): Promise<PipelineWithdrawal[]> {
  const position = startsAt(sql`updated_at`, sql`id`, q);
  const result = await db.execute(sql`
    select id, dataset, period, status, ${micros(sql`updated_at`)} as updated_at
    from import_batches
    where status in ('withdrawn', 'superseded') and ${position}
    order by updated_at, id
    limit ${q.limit + 1}
  `);
  return (result.rows as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    dataset: row.dataset as string,
    period: row.period as string,
    status: row.status as PipelineWithdrawal["status"],
    updatedAt: row.updated_at as string,
  }));
}

/** Stamps `collected_at` on each batch whose last row (number `rowCount + 1`) is among `rows`, once */
export async function stampCollected(db: Db, rows: readonly PipelineRow[]): Promise<string[]> {
  const ids = [
    ...new Set(rows.filter((r) => r.rowNumber === r.rowCount + 1).map((r) => r.batchId)),
  ];
  if (ids.length === 0) return [];
  const stamped = await db
    .update(importBatches)
    .set({ collectedAt: sql`now()` })
    .where(and(inArray(importBatches.id, ids), isNull(importBatches.collectedAt)))
    .returning({ id: importBatches.id });
  return stamped.map((b) => b.id);
}

export async function logPull(
  db: Db,
  entry: {
    route: "rows" | "withdrawals";
    dataset: ImportDataset | null;
    since: Date | null;
    cursorAt: string | null;
    rowCount: number;
    status: number;
  },
): Promise<void> {
  await db.insert(importPulls).values({
    route: entry.route,
    dataset: entry.dataset,
    since: entry.since,
    cursorAt: entry.cursorAt ? new Date(entry.cursorAt) : null,
    rowCount: entry.rowCount,
    status: entry.status,
  });
}
