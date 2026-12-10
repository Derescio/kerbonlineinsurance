import { and, eq, sql } from "drizzle-orm";

import { getDb, type Db } from "#/server/db/client";
import { files, importBatches, importRows, importUploads } from "#/server/db/schema";
import type { Tx } from "#/server/db/tx";
import type { CheckedBatch, ImportProblem } from "#/server/imports/check";

// The row helpers behind the imports.check job (6.12, decision 18): the upload as the job sees it,
// and storing or rejecting it. Callers hold the transaction; a batch's month is serialised by an
// advisory lock on dataset + period, and the newest upload of a month always wins.

const ROW_CHUNK = 1000;

export interface UploadForCheck {
  id: string;
  status: string;
  period: string;
  format: "xlsx" | "csv";
  dataset: string | null;
  createdAt: Date;
  objectKey: string;
}

/** The upload with its file's key, locked when given a transaction */
export async function uploadForCheck(
  db: Db | Tx,
  uploadId: string,
  lock = false,
): Promise<UploadForCheck | null> {
  const query = db
    .select({
      id: importUploads.id,
      status: importUploads.status,
      period: importUploads.period,
      format: importUploads.format,
      dataset: importUploads.dataset,
      createdAt: importUploads.createdAt,
      objectKey: files.objectKey,
    })
    .from(importUploads)
    .innerJoin(files, eq(files.id, importUploads.fileId))
    .where(eq(importUploads.id, uploadId));
  const [row] = lock ? await query.for("update", { of: importUploads }) : await query;
  return row ? { ...row, format: row.format as UploadForCheck["format"] } : null;
}

export interface StoredFile {
  batches: { id: string; dataset: string; rows: number; status: "ready" | "superseded" }[];
  /** The month's older batches this file replaced */
  superseded: string[];
}

async function newId(tx: Tx): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
  return rows[0]!.id;
}

async function insertRows(tx: Tx, batchId: string, batch: CheckedBatch): Promise<void> {
  for (let i = 0; i < batch.rows.length; i += ROW_CHUNK) {
    await tx.insert(importRows).values(
      batch.rows.slice(i, i + ROW_CHUNK).map((row) => ({
        batchId,
        rowNumber: row.rowNumber,
        data: row.data,
      })),
    );
  }
}

/**
 * Stores an accepted file's batches and marks the upload accepted. Per dataset, in key order so
 * two files lock in the same order: the month's ready batch from an older upload is superseded by
 * this one; one from a newer upload stays, and this batch is stored already superseded by it.
 */
export async function storeAccepted(
  tx: Tx,
  upload: { id: string; period: string; createdAt: Date },
  batches: readonly CheckedBatch[],
  now: Date,
): Promise<StoredFile> {
  const stored: StoredFile = { batches: [], superseded: [] };
  // Another check of the same month can hold its lock while it inserts up to 20,000 rows: wait
  // longer than the app's usual lock_timeout before giving up (this transaction only)
  // Both limits: withTx's 10s statement_timeout would otherwise cancel the wait first
  await tx.execute(
    sql`select set_config('statement_timeout', '60s', true), set_config('lock_timeout', '30s', true)`,
  );
  const ordered = [...batches].sort((a, b) => a.dataset.localeCompare(b.dataset));
  for (const batch of ordered) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`import:${batch.dataset}:${upload.period}`}))`,
    );
    const [current] = await tx
      .select({
        id: importBatches.id,
        uploadedAt: importUploads.createdAt,
        uploadId: importUploads.id,
      })
      .from(importBatches)
      .innerJoin(importUploads, eq(importUploads.id, importBatches.uploadId))
      .where(
        and(
          eq(importBatches.dataset, batch.dataset),
          eq(importBatches.period, upload.period),
          eq(importBatches.status, "ready"),
        ),
      )
      .for("update", { of: importBatches });
    const newer =
      current !== undefined &&
      (current.uploadedAt > upload.createdAt ||
        (current.uploadedAt.getTime() === upload.createdAt.getTime() &&
          current.uploadId > upload.id));

    const id = await newId(tx);
    const values = {
      id,
      uploadId: upload.id,
      dataset: batch.dataset,
      period: upload.period,
      sheet: batch.sheet,
      rowCount: batch.rows.length,
    };
    if (current && newer) {
      // A newer upload of the month finished first: this one arrives already replaced
      await tx
        .insert(importBatches)
        .values({ ...values, status: "superseded", supersededBy: current.id });
      stored.batches.push({
        id,
        dataset: batch.dataset,
        rows: batch.rows.length,
        status: "superseded",
      });
    } else if (current) {
      // Ours goes in pointing at the old one (the check needs a replacement that exists), the old
      // one then points at ours, and ours becomes the month's ready batch
      await tx
        .insert(importBatches)
        .values({ ...values, status: "superseded", supersededBy: current.id });
      await tx
        .update(importBatches)
        .set({ status: "superseded", supersededBy: id })
        .where(eq(importBatches.id, current.id));
      await tx
        .update(importBatches)
        .set({ status: "ready", supersededBy: null })
        .where(eq(importBatches.id, id));
      stored.superseded.push(current.id);
      stored.batches.push({ id, dataset: batch.dataset, rows: batch.rows.length, status: "ready" });
    } else {
      await tx.insert(importBatches).values({ ...values, status: "ready" });
      stored.batches.push({ id, dataset: batch.dataset, rows: batch.rows.length, status: "ready" });
    }
    await insertRows(tx, id, batch);
  }
  await tx
    .update(importUploads)
    .set({ status: "accepted", checkedAt: now })
    .where(eq(importUploads.id, upload.id));
  return stored;
}

/** Marks the upload rejected with its first problems and how many there were */
export async function rejectUpload(
  tx: Tx,
  uploadId: string,
  problems: readonly ImportProblem[],
  total: number,
  now: Date,
): Promise<void> {
  await tx
    .update(importUploads)
    .set({ status: "rejected", errors: [...problems], errorTotal: total, checkedAt: now })
    .where(eq(importUploads.id, uploadId));
}

/**
 * Runs the check straight after confirm commits (waitUntil), with the app's database and deps. A
 * failure to start is left for the retry cron. Imported lazily: the runner imports this module.
 */
export async function runImportCheckSoon(jobId: number): Promise<void> {
  const [{ runJob }, { jobDeps }, { logSafeError }] = await Promise.all([
    import("#/server/jobs/runner"),
    import("#/server/jobs/deps"),
    import("#/server/auth/errors"),
  ]);
  const deps = jobDeps();
  deps.defer(
    runJob(getDb(), jobId, deps).catch((error: unknown) => {
      console.error("[imports] run failed:", jobId, logSafeError(error));
    }),
  );
}
