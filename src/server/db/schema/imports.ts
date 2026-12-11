import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import { createdAt, id, oneOf, updatedAt } from "./columns";
import { files } from "./files";
import { staffMembers } from "./staff";
import {
  IMPORT_DATASETS,
  importBatchStatuses,
  importFormats,
  importUploadStatuses,
} from "./values";

// Staff spreadsheet imports (6.12): business data the app never reads, served to the pipeline by
// 6.13. An upload is one file; an accepted file becomes one batch per dataset in it, and a batch's
// rows are kept as checked, never edited. A correction is a withdrawal or a newer upload of the
// month, which supersedes the batch.

const PERIOD = sql.raw(`'^[0-9]{4}-(0[1-9]|1[0-2])$'`);

export const importUploads = pgTable(
  "import_uploads",
  {
    id: id(),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: "restrict" })
      .unique("import_uploads_file_id_unique"),
    uploadedBy: text()
      .notNull()
      .references(() => staffMembers.userId, { onDelete: "restrict" }),
    // As the uploader's computer named it, for the list
    fileName: text().notNull(),
    // The month every row falls in, `YYYY-MM`
    period: text().notNull(),
    format: text().notNull(),
    // A CSV holds the one dataset the uploader chose; a workbook's are its sheet names
    dataset: text(),
    status: text().notNull().default("checking"),
    // Up to 50 problems ({ sheet, row, column, message }) and how many there were in all
    errors: jsonb(),
    errorTotal: integer(),
    checkedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("import_uploads_period_check", sql`${t.period} ~ ${PERIOD}`),
    check("import_uploads_format_check", oneOf(t.format, importFormats)),
    check(
      "import_uploads_dataset_check",
      sql`(${t.format} = 'csv' and ${t.dataset} is not null and ${oneOf(t.dataset, IMPORT_DATASETS)}) or (${t.format} = 'xlsx' and ${t.dataset} is null)`,
    ),
    check("import_uploads_status_check", oneOf(t.status, importUploadStatuses)),
    check(
      "import_uploads_checked_check",
      sql`(${t.status} = 'checking') = (${t.checkedAt} is null)`,
    ),
    check(
      "import_uploads_errors_check",
      sql`(${t.status} = 'rejected') = (${t.errors} is not null and ${t.errorTotal} is not null)`,
    ),
    check("import_uploads_file_name_check", sql`length(${t.fileName}) between 1 and 200`),
    index().on(t.createdAt.desc(), t.id.desc()),
    index().on(t.updatedAt),
  ],
);

export const importBatches = pgTable(
  "import_batches",
  {
    id: id(),
    uploadId: uuid()
      .notNull()
      .references(() => importUploads.id, { onDelete: "restrict" }),
    dataset: text().notNull(),
    period: text().notNull(),
    // The workbook sheet it came from; null for a CSV
    sheet: text(),
    status: text().notNull().default("ready"),
    rowCount: integer().notNull(),
    supersededBy: uuid().references((): AnyPgColumn => importBatches.id, {
      onDelete: "restrict",
    }),
    withdrawnBy: text().references(() => staffMembers.userId, { onDelete: "restrict" }),
    withdrawnAt: timestamp({ withTimezone: true }),
    // When the 6.13 endpoint first served the batch's last row
    collectedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("import_batches_dataset_check", oneOf(t.dataset, IMPORT_DATASETS)),
    check("import_batches_period_check", sql`${t.period} ~ ${PERIOD}`),
    check("import_batches_status_check", oneOf(t.status, importBatchStatuses)),
    check("import_batches_row_count_check", sql`${t.rowCount} > 0`),
    check(
      "import_batches_superseded_check",
      sql`(${t.status} = 'superseded') = (${t.supersededBy} is not null)`,
    ),
    check(
      "import_batches_withdrawn_check",
      sql`(${t.status} = 'withdrawn') = (${t.withdrawnBy} is not null and ${t.withdrawnAt} is not null)`,
    ),
    uniqueIndex("import_batches_one_ready")
      .on(t.dataset, t.period)
      .where(sql`${t.status} = 'ready'`),
    index().on(t.updatedAt, t.id),
    index().on(t.uploadId),
  ],
);

export const importRows = pgTable(
  "import_rows",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    batchId: uuid()
      .notNull()
      .references(() => importBatches.id, { onDelete: "restrict" }),
    // As in the sheet: the header is row 1
    rowNumber: integer().notNull(),
    // Column names as keys, values as checked (dates `YYYY-MM-DD`, whole numbers)
    data: jsonb().notNull(),
    // 6.13's watermark; rows are never updated (0038's trigger refuses it)
    updatedAt: updatedAt(),
  },
  (t) => [
    check("import_rows_row_number_check", sql`${t.rowNumber} >= 2`),
    uniqueIndex("import_rows_batch_row_unique").on(t.batchId, t.rowNumber),
    index().on(t.updatedAt, t.id),
  ],
);

// One request to the 6.13 import endpoint that got past the pipeline key: which feed, from where,
// how many rows it served and the answer's status. Kept 90 days for debugging the pipeline's runs,
// then deleted by housekeeping, so only updates are refused.
export const importPulls = pgTable(
  "import_pulls",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    route: text().notNull(),
    // The rows feed's dataset; null for withdrawals
    dataset: text(),
    // The `since` the request gave, before the overlap
    since: timestamp({ withTimezone: true }),
    // Where the request's cursor stood; null on a run's first page
    cursorAt: timestamp({ withTimezone: true }),
    rowCount: integer().notNull(),
    status: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("import_pulls_route_check", sql`${t.route} in ('rows', 'withdrawals')`),
    check(
      "import_pulls_dataset_check",
      sql`(${t.route} = 'rows') = (${t.dataset} is not null) and (${t.dataset} is null or ${oneOf(t.dataset, IMPORT_DATASETS)})`,
    ),
    check("import_pulls_row_count_check", sql`${t.rowCount} >= 0`),
    check("import_pulls_status_check", sql`${t.status} between 100 and 599`),
    index().on(t.createdAt),
  ],
);
