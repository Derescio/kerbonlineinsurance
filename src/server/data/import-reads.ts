import { and, asc, desc, eq, exists, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import type {
  ImportBatchLine,
  ImportPage,
  ImportProblem,
  ImportTemplate,
  ImportUploadDetail,
  ImportUploadStatus,
  ImportUploadView,
  ReadyDataset,
} from "#/features/staff/imports/types";
import { audit } from "#/server/audit/audit";
import { requirePermission } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import { files, importBatches, importUploads, staffMembers } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { IMPORT_DATASETS, XLSX_MIME, type ImportDataset } from "#/server/db/schema/values";
import { CHECK_STALE_MS, COULDNT_CHECK } from "#/server/imports/job";
import { csvTemplate, workbookTemplate } from "#/server/imports/templates";

import { defineRead, defineWrite, rejected } from "./define";
import { linkFor } from "./file-rows";
import type { FileLink } from "./files";

// The imports page's reads and the withdraw (6.12, decisions 15 and 21–28). Every one needs
// data.upload. The upload writes are in imports.ts.

const PAGE_SIZE = 20;

// Postgres keeps microseconds and the cursor a JavaScript Date's milliseconds: the list orders and
// compares at the millisecond, so two uploads inside one never straddle a page break unseen
const createdMs = sql`date_trunc('milliseconds', ${importUploads.createdAt})`;
const PERIOD = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const listInput = z.object({
  dataset: z.enum(IMPORT_DATASETS).optional(),
  cursor: z.object({ createdAt: z.iso.datetime(), id: z.uuid() }).optional(),
});

interface UploadRow {
  id: string;
  period: string;
  format: string;
  dataset: string | null;
  fileName: string;
  fileId: string;
  fileStatus: string;
  uploadedBy: string;
  createdAt: Date;
  status: string;
  errors: unknown;
  errorTotal: number | null;
}

const uploadColumns = {
  id: importUploads.id,
  period: importUploads.period,
  format: importUploads.format,
  dataset: importUploads.dataset,
  fileName: importUploads.fileName,
  fileId: importUploads.fileId,
  fileStatus: files.status,
  uploadedBy: staffMembers.displayName,
  createdAt: importUploads.createdAt,
  status: importUploads.status,
  errors: importUploads.errors,
  errorTotal: importUploads.errorTotal,
};

/** How an upload reads: a check running too long has died, and says so */
function statusOf(row: UploadRow, now: Date): ImportUploadStatus {
  if (row.status === "checking") {
    return now.getTime() - row.createdAt.getTime() > CHECK_STALE_MS ? "couldnt_check" : "checking";
  }
  if (row.status === "rejected") {
    const errors = (row.errors ?? []) as ImportProblem[];
    return errors.length === 1 && errors[0]!.message === COULDNT_CHECK
      ? "couldnt_check"
      : "rejected";
  }
  return "accepted";
}

/** Each upload's batch lines by dataset name, limited to one dataset if given */
async function linesFor(
  db: Db,
  uploadIds: string[],
  dataset: ImportDataset | undefined,
): Promise<Map<string, ImportBatchLine[]>> {
  const lines = new Map<string, ImportBatchLine[]>();
  if (uploadIds.length === 0) return lines;
  const replacement = alias(importBatches, "replacement");
  const replacementUpload = alias(importUploads, "replacement_upload");
  const rows = await db
    .select({
      uploadId: importBatches.uploadId,
      id: importBatches.id,
      dataset: importBatches.dataset,
      rows: importBatches.rowCount,
      status: importBatches.status,
      withdrawnAt: importBatches.withdrawnAt,
      withdrawnBy: staffMembers.displayName,
      replacedByUploadAt: replacementUpload.createdAt,
      collectedAt: importBatches.collectedAt,
      updatedAt: importBatches.updatedAt,
    })
    .from(importBatches)
    .leftJoin(staffMembers, eq(staffMembers.userId, importBatches.withdrawnBy))
    .leftJoin(replacement, eq(replacement.id, importBatches.supersededBy))
    .leftJoin(replacementUpload, eq(replacementUpload.id, replacement.uploadId))
    .where(
      and(
        inArray(importBatches.uploadId, uploadIds),
        dataset ? eq(importBatches.dataset, dataset) : undefined,
      ),
    )
    .orderBy(asc(importBatches.dataset));
  for (const row of rows) {
    const line: ImportBatchLine = {
      id: row.id,
      dataset: row.dataset as ImportDataset,
      rows: row.rows,
      status: row.status as ImportBatchLine["status"],
      withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
      withdrawnBy: row.withdrawnBy,
      replacedByUploadAt: row.replacedByUploadAt?.toISOString() ?? null,
      collectedAt: row.collectedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
    lines.set(row.uploadId, [...(lines.get(row.uploadId) ?? []), line]);
  }
  return lines;
}

function toView(row: UploadRow, batches: ImportBatchLine[], now: Date): ImportUploadView {
  return {
    id: row.id,
    period: row.period,
    format: row.format as ImportUploadView["format"],
    dataset: row.dataset as ImportDataset | null,
    fileName: row.fileName,
    fileId: row.fileStatus === "deleted" ? null : row.fileId,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt.toISOString(),
    status: statusOf(row, now),
    problemTotal: row.errorTotal,
    batches,
  };
}

/** Uploads newest first, 20 a page; with a dataset, only uploads holding it and only its lines */
export const staffListImports = defineRead(
  "data.upload",
  listInput,
  async (_actor, input, db): Promise<ImportPage> => {
    const holds = input.dataset
      ? or(
          eq(importUploads.dataset, input.dataset),
          exists(
            db
              .select({ one: sql`1` })
              .from(importBatches)
              .where(
                and(
                  eq(importBatches.uploadId, importUploads.id),
                  eq(importBatches.dataset, input.dataset),
                ),
              ),
          ),
        )
      : undefined;
    const before = input.cursor
      ? sql`(${createdMs}, ${importUploads.id}) < (${input.cursor.createdAt}::timestamptz, ${input.cursor.id}::uuid)`
      : undefined;
    const rows = await db
      .select(uploadColumns)
      .from(importUploads)
      .innerJoin(files, eq(files.id, importUploads.fileId))
      .innerJoin(staffMembers, eq(staffMembers.userId, importUploads.uploadedBy))
      .where(and(holds, before))
      .orderBy(desc(createdMs), desc(importUploads.id))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    const lines = await linesFor(
      db,
      page.map((r) => r.id),
      input.dataset,
    );
    const now = new Date();
    const last = page.at(-1);
    return {
      uploads: page.map((row) => toView(row, lines.get(row.id) ?? [], now)),
      next:
        rows.length > PAGE_SIZE && last
          ? { createdAt: last.createdAt.toISOString(), id: last.id }
          : null,
    };
  },
);

/** One upload with its problems: the dialog's poll and View problems */
export const staffGetImportUpload = defineRead(
  "data.upload",
  z.object({ uploadId: z.uuid() }),
  async (_actor, { uploadId }, db): Promise<ImportUploadDetail> => {
    const [row] = await db
      .select(uploadColumns)
      .from(importUploads)
      .innerJoin(files, eq(files.id, importUploads.fileId))
      .innerJoin(staffMembers, eq(staffMembers.userId, importUploads.uploadedBy))
      .where(eq(importUploads.id, uploadId));
    if (!row) throw new AuthzError("NOT_FOUND");
    const lines = await linesFor(db, [row.id], undefined);
    return {
      ...toView(row, lines.get(row.id) ?? [], new Date()),
      problems: (row.errors ?? []) as ImportProblem[],
    };
  },
);

/** The month's ready datasets, for the replace warning (decision 22) */
export const staffImportsReadyFor = defineRead(
  "data.upload",
  z.object({ period: PERIOD, dataset: z.enum(IMPORT_DATASETS).optional() }),
  async (_actor, input, db): Promise<ReadyDataset[]> => {
    const rows = await db
      .select({
        dataset: importBatches.dataset,
        rows: importBatches.rowCount,
        uploadedAt: importUploads.createdAt,
      })
      .from(importBatches)
      .innerJoin(importUploads, eq(importUploads.id, importBatches.uploadId))
      .where(
        and(
          eq(importBatches.period, input.period),
          eq(importBatches.status, "ready"),
          input.dataset ? eq(importBatches.dataset, input.dataset) : undefined,
        ),
      )
      .orderBy(asc(importBatches.dataset));
    return rows.map((r) => ({
      dataset: r.dataset as ImportDataset,
      rows: r.rows,
      uploadedAt: r.uploadedAt.toISOString(),
    }));
  },
);

/** A link to an import's original file, recorded as a file.viewed (decision 24) */
export const staffImportFileUrl = defineRead(
  "data.upload",
  z.object({ fileId: z.uuid() }),
  async (actor, { fileId }, db): Promise<FileLink> =>
    withTx(db, async (tx) => {
      const [file] = await tx
        .select({
          id: files.id,
          objectKey: files.objectKey,
          thumbKey: files.thumbKey,
          mime: files.mime,
        })
        .from(files)
        .innerJoin(importUploads, eq(importUploads.fileId, files.id))
        .where(and(eq(files.id, fileId), eq(files.kind, "data_import"), eq(files.status, "ready")));
      if (!file) throw new AuthzError("NOT_FOUND");
      await audit(tx, { actor, action: "file.viewed", entityId: fileId });
      return linkFor(file);
    }),
);

/** "Download template": the workbook, or one dataset's CSV (decision 15) */
export const staffImportTemplate = defineRead(
  "data.upload",
  z.object({ dataset: z.enum(IMPORT_DATASETS).optional() }),
  async (_actor, { dataset }): Promise<ImportTemplate> => {
    if (!dataset) {
      return {
        fileName: "kerb-import-template.xlsx",
        contentType: XLSX_MIME,
        body: await workbookTemplate(),
      };
    }
    return {
      fileName: `${dataset}-template.csv`,
      contentType: "text/csv; charset=utf-8",
      body: new TextEncoder().encode(csvTemplate(dataset)),
    };
  },
);

export const BATCH_CHANGED = "This batch has changed. Refresh to see it.";

/** Withdraws a ready batch as the person saw it (decision 21); the pipeline deletes its rows */
export const staffWithdrawImportBatch = defineWrite(
  z.object({ batchId: z.uuid(), seenUpdatedAt: z.iso.datetime() }),
  { idempotent: { action: "import.withdraw" } },
  async (actor, { batchId, seenUpdatedAt }, tx) => {
    requirePermission(actor, "data.upload");
    const [batch] = await tx
      .select()
      .from(importBatches)
      .where(eq(importBatches.id, batchId))
      .for("update");
    if (!batch) throw new AuthzError("NOT_FOUND");
    // Compared at the millisecond, as the browser holds it
    if (batch.status !== "ready" || batch.updatedAt.toISOString() !== seenUpdatedAt) {
      return rejected(BATCH_CHANGED);
    }
    await tx
      .update(importBatches)
      .set({ status: "withdrawn", withdrawnBy: actor.userId, withdrawnAt: sql`now()` })
      .where(eq(importBatches.id, batchId));
    await audit(tx, {
      actor,
      action: "import.withdrawn",
      entityId: batchId,
      changes: { dataset: batch.dataset, period: batch.period, rows: batch.rowCount },
    });
    return { batchId };
  },
);
