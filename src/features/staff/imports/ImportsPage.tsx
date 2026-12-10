import { useCallback, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Icon } from "#/components/display/Icon";
import { Dialog } from "#/components/feedback/Dialog";
import { useToast } from "#/components/feedback/Toaster";
import { Select } from "#/components/forms/Select";
import { MenuButton, type MenuItem } from "#/components/navigation/MenuButton";
import { IMPORT_DATASETS, type ImportDataset } from "#/server/db/schema/values";

import {
  datasetName,
  datasetPhrase,
  formatLabel,
  monthLabel,
  rowsLabel,
  shortDay,
  shortTime,
} from "./format";
import { ProblemsTable } from "./ProblemsTable";
import type {
  ImportActions,
  ImportBatchLine,
  ImportPage,
  ImportSearch,
  ImportUploadDetail,
  ImportUploadView,
} from "./types";
import { UploadDialog } from "./UploadDialog";
import { useImportUpload } from "./use-import-upload";
import { WithdrawDialog } from "./WithdrawDialog";
import "./imports.css";

// The imports page (6.12, decisions 25–28; frames 393:20587 to 393:27720). Shared UI: the route
// passes the page of uploads and the server calls in. Each upload is a row group: its month, file
// and who uploaded it, then one line per dataset it held.

const TEMPLATE = "/api/staff/imports/template";

const TEMPLATE_ITEMS: MenuItem[] = [
  { label: "Workbook, all datasets (.xlsx)", href: TEMPLATE },
  ...IMPORT_DATASETS.map((d) => ({
    label: `${datasetName(d)} (.csv)`,
    href: `${TEMPLATE}?dataset=${d}`,
  })),
];

function TemplateMenu() {
  return (
    <MenuButton items={TEMPLATE_ITEMS} buttonClassName="kb-btn kb-btn--secondary kb-btn--md">
      Download template <Icon name="chevron-down" size={18} />
    </MenuButton>
  );
}

/** A rejected file's original stays downloadable for 30 days (decisions 24 and 32) */
function DownloadOriginal({
  upload,
  onDownload,
}: {
  upload: ImportUploadView;
  onDownload: (fileId: string) => void;
}) {
  if (!upload.fileId) return null;
  const fileId = upload.fileId;
  return (
    <button type="button" className="imports__link" onClick={() => onDownload(fileId)}>
      Download original
    </button>
  );
}

function UploadStatus({
  upload,
  onViewProblems,
  onDownload,
}: {
  upload: ImportUploadView;
  onViewProblems: () => void;
  onDownload: (fileId: string) => void;
}) {
  switch (upload.status) {
    case "checking":
      return (
        <Badge tone="info" className="imports__checking">
          <span className="import-upload__spinner" aria-hidden="true" /> Checking…
        </Badge>
      );
    case "couldnt_check":
      return (
        <span className="imports__rejected">
          <Badge tone="danger">Couldn’t check</Badge>
          <DownloadOriginal upload={upload} onDownload={onDownload} />
        </span>
      );
    case "rejected":
      return (
        <span className="imports__rejected">
          <Badge tone="danger">
            Rejected · {upload.problemTotal} {upload.problemTotal === 1 ? "problem" : "problems"}
          </Badge>
          <button type="button" className="imports__link" onClick={onViewProblems}>
            View problems
          </button>
          <DownloadOriginal upload={upload} onDownload={onDownload} />
        </span>
      );
    case "accepted":
      return <Badge tone="success">Accepted</Badge>;
  }
}

function LineStatus({ line }: { line: ImportBatchLine }) {
  if (line.status === "ready") return <Badge tone="success">Ready</Badge>;
  if (line.status === "superseded") {
    return (
      <span className="imports__line-status">
        <Badge>Replaced</Badge>
        {line.replacedByUploadAt && <span>by the {shortDay(line.replacedByUploadAt)} upload</span>}
      </span>
    );
  }
  return (
    <span className="imports__line-status">
      <Badge>Withdrawn</Badge>
      {line.withdrawnAt && (
        <span>
          {shortDay(line.withdrawnAt)}
          {line.withdrawnBy ? ` by ${line.withdrawnBy}` : ""}
        </span>
      )}
    </span>
  );
}

function Collection({ line }: { line: ImportBatchLine }) {
  if (line.status !== "withdrawn" && line.collectedAt) {
    return (
      <span className="imports__collection">
        <Icon name="check" size={16} /> Collected {shortTime(line.collectedAt)}
      </span>
    );
  }
  if (line.status === "ready") {
    return (
      <span className="imports__collection">
        <Icon name="clock" size={16} /> Waiting for the pipeline
      </span>
    );
  }
  return <span aria-label="Not collected">—</span>;
}

function DatasetCell({ dataset }: { dataset: ImportDataset }) {
  return (
    <>
      <span className="imports__dataset">{datasetName(dataset)}</span>
      <code className="imports__key">{dataset}</code>
    </>
  );
}

function UploadGroup({
  upload,
  onViewProblems,
  onWithdraw,
  onDownload,
}: {
  upload: ImportUploadView;
  onViewProblems: () => void;
  onWithdraw: (line: ImportBatchLine) => void;
  onDownload: (fileId: string) => void;
}) {
  const month = monthLabel(upload.period);
  const uploadDay = shortDay(upload.createdAt);
  // A CSV still checking shows its dataset with nothing known yet (frame 393:20587)
  const pending = upload.batches.length === 0 && upload.dataset && upload.status === "checking";
  return (
    <tbody className="imports__group" aria-label={`${month} upload ${upload.fileName}`}>
      <tr className="imports__upload">
        <th scope="rowgroup" colSpan={2} className="imports__upload-what">
          <span className="imports__upload-what-inner">
            <span className="imports__month">{month}</span>
            <span className="imports__file">
              {upload.fileName} · {formatLabel(upload.format)}
            </span>
          </span>
        </th>
        <td colSpan={2} className="imports__upload-who">
          {upload.uploadedBy} · {shortTime(upload.createdAt)}
        </td>
        <td colSpan={2} className="imports__upload-status">
          <UploadStatus upload={upload} onViewProblems={onViewProblems} onDownload={onDownload} />
        </td>
      </tr>
      {pending && (
        <tr className="imports__line">
          <td className="imports__line-what">
            <DatasetCell dataset={upload.dataset!} />
          </td>
          <td>—</td>
          <td>—</td>
          <td colSpan={3}>—</td>
        </tr>
      )}
      {upload.batches.map((line) => {
        const items: MenuItem[] = [];
        if (upload.fileId) {
          const fileId = upload.fileId;
          items.push({ label: "Download original", onSelect: () => onDownload(fileId) });
        }
        if (line.status === "ready")
          items.push({ label: "Withdraw", onSelect: () => onWithdraw(line) });
        return (
          <tr key={line.id} className="imports__line">
            <td className="imports__line-what">
              <DatasetCell dataset={line.dataset} />
            </td>
            <td className="imports__rows">{rowsLabel(line.rows)}</td>
            <td colSpan={2}>
              <LineStatus line={line} />
            </td>
            <td>
              <Collection line={line} />
            </td>
            <td className="imports__actions">
              {items.length > 0 && (
                <MenuButton
                  items={items}
                  accessibleName={`Actions for ${datasetName(line.dataset)}, ${month}, ${uploadDay} upload`}
                  buttonClassName="kb-btn kb-btn--ghost kb-btn--sm imports__more"
                >
                  <span aria-hidden="true">⋯</span>
                </MenuButton>
              )}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}

export function ImportsPage({
  search,
  page,
  actions,
  now,
  onNavigate,
  onChanged,
}: {
  search: ImportSearch;
  page: ImportPage;
  actions: ImportActions;
  /** The loader's instant: the upload dialog's months */
  now: number;
  onNavigate: (search: ImportSearch) => void;
  /** Re-reads the list */
  onChanged: () => void;
}) {
  const toast = useToast();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [problemsOf, setProblemsOf] = useState<ImportUploadDetail | null>(null);
  const [withdrawing, setWithdrawing] = useState<{ line: ImportBatchLine; period: string } | null>(
    null,
  );

  const onDone = useCallback(
    (detail: ImportUploadDetail) => {
      onChanged();
      if (detail.status === "accepted") {
        const n = detail.batches.length;
        toast({
          tone: "success",
          title: `Imported: ${n} ${n === 1 ? "dataset" : "datasets"} for ${monthLabel(detail.period)}`,
        });
      }
    },
    [onChanged, toast],
  );
  const upload = useImportUpload(actions, onDone);

  async function viewProblems(uploadId: string) {
    setProblemsOf(await actions.get(uploadId));
  }

  async function download(fileId: string) {
    window.open(await actions.fileUrl(fileId), "_blank", "noopener");
  }

  const filter = (
    <div className="imports__filters">
      <Select
        label="Dataset"
        value={search.dataset ?? ""}
        onChange={(event) => {
          const dataset = event.target.value as ImportDataset | "";
          onNavigate(dataset ? { dataset } : {});
        }}
        options={[
          { value: "", label: "All datasets" },
          ...IMPORT_DATASETS.map((d) => ({ value: d, label: datasetName(d) })),
        ]}
      />
    </div>
  );

  return (
    <section className="imports" aria-labelledby="imports-title">
      <div className="imports__head">
        <div>
          <h1 id="imports-title" className="imports__title">
            Imports
          </h1>
          <p className="imports__intro">
            Upload marketing numbers for the data pipeline. Each file covers one month.
          </p>
        </div>
        <div className="imports__head-actions">
          <TemplateMenu />
          <Button onClick={() => setUploadOpen(true)}>Upload file</Button>
        </div>
      </div>

      {page.uploads.length === 0 && !search.dataset && !search.cursor ? (
        <div className="imports__empty">
          <p className="imports__empty-title">No uploads yet</p>
          <p>Download the template, fill in a month, then upload it here.</p>
          <a className="kb-btn kb-btn--secondary kb-btn--md" href={TEMPLATE}>
            Download template
          </a>
        </div>
      ) : (
        <>
          {filter}
          {page.uploads.length === 0 ? (
            <div className="imports__empty">
              <p>No uploads of {search.dataset ? datasetPhrase(search.dataset) : "this"} yet.</p>
            </div>
          ) : (
            <div className="imports__table-wrap">
              <table className="imports__table">
                <caption className="kb-sr-only">Uploads, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Upload and dataset</th>
                    <th scope="col">Rows</th>
                    <th scope="col" colSpan={2}>
                      Dataset status
                    </th>
                    <th scope="col">Pipeline collection</th>
                    <th scope="col">
                      <span className="kb-sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                {page.uploads.map((u) => (
                  <UploadGroup
                    key={u.id}
                    upload={u}
                    onViewProblems={() => void viewProblems(u.id)}
                    onWithdraw={(line) => setWithdrawing({ line, period: u.period })}
                    onDownload={(fileId) => void download(fileId)}
                  />
                ))}
              </table>
            </div>
          )}
          {(page.next || search.cursor) && (
            <nav className="imports__paging" aria-label="Pages">
              {search.cursor && (
                <Button
                  variant="ghost"
                  onClick={() => onNavigate(search.dataset ? { dataset: search.dataset } : {})}
                >
                  Back to newest
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={!page.next}
                onClick={() =>
                  page.next &&
                  onNavigate({
                    ...(search.dataset ? { dataset: search.dataset } : {}),
                    cursor: `${page.next.createdAt}~${page.next.id}`,
                  })
                }
              >
                Older
              </Button>
            </nav>
          )}
        </>
      )}

      <UploadDialog
        open={uploadOpen}
        now={now}
        state={upload.state}
        readyFor={actions.readyFor}
        onStart={(file, period, dataset) => void upload.start(file, period, dataset)}
        onReset={upload.reset}
        onClose={() => setUploadOpen(false)}
      />
      <Dialog
        open={problemsOf !== null}
        onClose={() => setProblemsOf(null)}
        size="lg"
        title={problemsOf ? `Problems in ${problemsOf.fileName}` : "Problems"}
        actions={
          <Button variant="secondary" onClick={() => setProblemsOf(null)}>
            Close
          </Button>
        }
      >
        {problemsOf && (
          <ProblemsTable
            problems={problemsOf.problems}
            total={problemsOf.problemTotal ?? problemsOf.problems.length}
          />
        )}
      </Dialog>
      <WithdrawDialog
        line={withdrawing?.line ?? null}
        period={withdrawing?.period ?? ""}
        withdraw={actions.withdraw}
        onClose={() => setWithdrawing(null)}
        onStale={onChanged}
        onWithdrawn={(sentence) => {
          toast({ tone: "success", title: sentence });
          onChanged();
        }}
      />
    </section>
  );
}
