import type { ImportProblem } from "#/server/imports/check";
import type { ImportDataset } from "#/server/db/schema/values";

// What the imports page reads (6.12, decisions 25–28). Times are ISO strings.

export type { ImportProblem };

export interface ImportBatchLine {
  id: string;
  dataset: ImportDataset;
  rows: number;
  status: "ready" | "withdrawn" | "superseded";
  /** The withdrawal, when withdrawn */
  withdrawnAt: string | null;
  withdrawnBy: string | null;
  /** When the upload that replaced it was made, when superseded */
  replacedByUploadAt: string | null;
  /** When the pipeline first served its last row (6.13); null until then */
  collectedAt: string | null;
  /** For the withdraw's stale check */
  updatedAt: string;
}

export type ImportUploadStatus = "checking" | "accepted" | "rejected" | "couldnt_check";

export interface ImportUploadView {
  id: string;
  /** `YYYY-MM` */
  period: string;
  format: "xlsx" | "csv";
  /** A CSV's dataset; null for a workbook */
  dataset: ImportDataset | null;
  fileName: string;
  /** Null once the original has been cleaned up (a rejected file, after 30 days) */
  fileId: string | null;
  uploadedBy: string;
  createdAt: string;
  status: ImportUploadStatus;
  /** How many problems a rejected file had */
  problemTotal: number | null;
  batches: ImportBatchLine[];
}

export interface ImportCursor {
  createdAt: string;
  id: string;
}

export interface ImportPage {
  uploads: ImportUploadView[];
  next: ImportCursor | null;
}

export type ImportUploadDetail = ImportUploadView & { problems: ImportProblem[] };

export interface ReadyDataset {
  dataset: ImportDataset;
  rows: number;
  uploadedAt: string;
}

export interface ImportTemplate {
  fileName: string;
  contentType: string;
  body: Uint8Array;
}

export interface ImportSearch {
  dataset?: ImportDataset;
  /** The page's cursor, `createdAt~id` in the URL */
  cursor?: string;
}

/** What an upload from the dialog came to: the upload to watch, or the sentence to show */
export type UploadOutcome = { uploadId: string } | { error: string };

/** The page's server calls, handed in by the route (no component imports a server function) */
export interface ImportActions {
  get: (uploadId: string) => Promise<ImportUploadDetail>;
  readyFor: (period: string, dataset?: ImportDataset) => Promise<ReadyDataset[]>;
  withdraw: (
    batchId: string,
    seenUpdatedAt: string,
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
  fileUrl: (fileId: string) => Promise<string>;
  upload: (
    file: File,
    period: string,
    dataset: ImportDataset | null,
    onProgress: (fraction: number) => void,
  ) => Promise<UploadOutcome>;
}
