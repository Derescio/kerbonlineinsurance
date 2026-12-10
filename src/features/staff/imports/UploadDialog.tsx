import { useEffect, useId, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Icon } from "#/components/display/Icon";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { describedBy, Field } from "#/components/forms/Field";
import { Select } from "#/components/forms/Select";
import { IMPORT_DATASETS, type ImportDataset } from "#/server/db/schema/values";
import { allowedPeriods } from "#/server/imports/periods";
import { MB, UPLOAD_COPY } from "#/server/uploads/limits";

import { datasetName, monthLabel, rowsLabel, shortDay } from "./format";
import { ProblemsTable } from "./ProblemsTable";
import type { ImportActions, ReadyDataset } from "./types";
import type { UploadState } from "./use-import-upload";

// "Upload a file" (6.12, decisions 22 and 26; frames 393:22577 to 393:25519): the file, its month
// and, for a CSV, its dataset; the warning when the month already has data; then the check and
// what it found. The upload itself runs on the page (use-import-upload.ts).

const MAX_BYTES = 10 * MB;
export const COULDNT_CHECK = "We couldn’t check this file. Please try again.";

/** The format a file's name says it is, or null */
function formatOf(file: File): "xlsx" | "csv" | null {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return "xlsx";
  if (name.endsWith(".csv")) return "csv";
  return null;
}

function sizeLabel(bytes: number): string {
  return bytes < MB
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / MB).toFixed(1)} MB`;
}

export function UploadDialog({
  open,
  now,
  state,
  readyFor,
  onStart,
  onReset,
  onClose,
}: {
  open: boolean;
  now: number;
  state: UploadState;
  readyFor: ImportActions["readyFor"];
  onStart: (file: File, period: string, dataset: ImportDataset | null) => void;
  /** Back to an empty form: Upload another file, Try again */
  onReset: () => void;
  onClose: () => void;
}) {
  const fileId = useId();
  const periods = allowedPeriods(new Date(now));
  const [file, setFile] = useState<File | null>(null);
  const [period, setPeriod] = useState(periods[1]!);
  const [dataset, setDataset] = useState<ImportDataset | "">("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [datasetError, setDatasetError] = useState<string | null>(null);
  const [ready, setReady] = useState<ReadyDataset[]>([]);

  const format = file ? formatOf(file) : null;
  const shownError = fileError ?? (state.phase === "refused" ? state.error : null);

  // The month's data this file would replace: the chosen dataset for a CSV, all of them for a
  // workbook (the browser doesn't open the file)
  useEffect(() => {
    if (!open || !file || !format) {
      setReady([]);
      return;
    }
    if (format === "csv" && !dataset) {
      setReady([]);
      return;
    }
    let current = true;
    readyFor(period, format === "csv" ? (dataset as ImportDataset) : undefined)
      .then((rows) => current && setReady(rows))
      .catch(() => current && setReady([]));
    return () => {
      current = false;
    };
  }, [open, file, format, period, dataset, readyFor]);

  function clearForm() {
    setFile(null);
    setDataset("");
    setFileError(null);
    setDatasetError(null);
    setReady([]);
  }

  function close() {
    if (state.phase !== "sending" && state.phase !== "checking") {
      clearForm();
      onReset();
    }
    onClose();
  }

  function again() {
    clearForm();
    onReset();
  }

  function submit() {
    setFileError(null);
    setDatasetError(null);
    if (!file) return setFileError("Choose a file to upload.");
    if (!format) return setFileError(UPLOAD_COPY.notSpreadsheet);
    if (file.size > MAX_BYTES) return setFileError(UPLOAD_COPY.tooBig);
    if (format === "csv" && !dataset)
      return setDatasetError("Choose which dataset this CSV holds.");
    onStart(file, period, format === "csv" ? (dataset as ImportDataset) : null);
  }

  const working = state.phase === "sending" || state.phase === "checking";
  const done = state.phase === "done" ? state.detail : null;

  let body;
  let actions;
  if (working) {
    body = (
      <div className="import-upload__checking" role="status">
        <p className="import-upload__file">
          <Icon name="file-spreadsheet" size={18} /> {file?.name}
        </p>
        <p className="import-upload__progress">
          <span className="import-upload__spinner" aria-hidden="true" />
          Checking every row…
        </p>
        <p className="import-upload__hint">You can close this. The list shows when it’s done.</p>
      </div>
    );
    actions = (
      <Button variant="secondary" onClick={close}>
        Close
      </Button>
    );
  } else if (done && done.status === "accepted") {
    body = (
      <Alert tone="success" title={`Imported for ${monthLabel(done.period)}`} announce>
        <ul className="import-upload__imported">
          {done.batches.map((line) => (
            <li key={line.id}>
              {datasetName(line.dataset)} · {rowsLabel(line.rows)}
            </li>
          ))}
        </ul>
        <p>The pipeline will collect these on its next run.</p>
      </Alert>
    );
    actions = <Button onClick={close}>Done</Button>;
  } else if (done && done.status === "rejected") {
    body = (
      <>
        <Alert tone="danger" announce>
          We couldn’t import this file. Nothing was stored.
        </Alert>
        <ProblemsTable problems={done.problems} total={done.problemTotal ?? done.problems.length} />
        <p className="import-upload__hint">Fix these and upload the file again.</p>
      </>
    );
    actions = (
      <>
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
        <Button onClick={again}>Upload another file</Button>
      </>
    );
  } else if (done) {
    body = (
      <Alert tone="danger" announce>
        {COULDNT_CHECK}
      </Alert>
    );
    actions = (
      <>
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
        <Button onClick={again}>Try again</Button>
      </>
    );
  } else {
    body = (
      <div className="import-upload__form">
        <Field
          id={fileId}
          label="File"
          hint=".xlsx workbook or .csv, up to 10 MB"
          error={shownError ?? undefined}
        >
          <div className={shownError ? "kb-control kb-control--error" : "kb-control"}>
            <input
              id={fileId}
              type="file"
              className="import-upload__input"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-describedby={describedBy(fileId, {
                hint: ".xlsx workbook or .csv, up to 10 MB",
                error: shownError ?? undefined,
              })}
              aria-invalid={shownError ? true : undefined}
              onChange={(event) => {
                setFileError(null);
                setFile(event.target.files?.[0] ?? null);
              }}
            />
          </div>
        </Field>
        {file && (
          <p className="import-upload__file">
            <Icon name="file-spreadsheet" size={18} /> {file.name} · {sizeLabel(file.size)}
          </p>
        )}
        <Select
          label="Month"
          value={period}
          onChange={(event) => setPeriod(event.target.value)}
          options={periods.map((p) => ({ value: p, label: monthLabel(p) }))}
        />
        {format === "csv" && (
          <Select
            label="Which dataset is this?"
            value={dataset}
            placeholder="Choose a dataset"
            error={datasetError ?? undefined}
            onChange={(event) => {
              setDatasetError(null);
              setDataset(event.target.value as ImportDataset);
            }}
            options={IMPORT_DATASETS.map((d) => ({ value: d, label: datasetName(d) }))}
          />
        )}
        {ready.length > 0 && (
          <Alert tone="warning">
            <p className="import-upload__warning-title">
              {monthLabel(period)} already has data. This file replaces any of these it contains:
            </p>
            <ul className="import-upload__replaces">
              {ready.map((r) => (
                <li key={r.dataset}>
                  {datasetName(r.dataset)} · {rowsLabel(r.rows)} · {shortDay(r.uploadedAt)}
                </li>
              ))}
            </ul>
            <p>Nothing is replaced unless the file passes every check.</p>
          </Alert>
        )}
      </div>
    );
    actions = (
      <>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button onClick={submit}>{ready.length > 0 ? "Upload and replace" : "Upload"}</Button>
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Upload a file"
      size={done && done.status === "rejected" ? "lg" : "md"}
      actions={actions}
      className="import-upload"
    >
      {body}
    </Dialog>
  );
}
