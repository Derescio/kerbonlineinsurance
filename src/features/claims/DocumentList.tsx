import { IconButton } from "#/components/actions/IconButton";
import { Icon } from "#/components/display/Icon";
import { cx } from "#/lib/cx";

import { ProgressBar } from "./PhotoGrid";
import type { UploadItem } from "./use-claim-uploads";

// The PDFs as file rows (6.5, decision 3; Figma 293:15424): the name, then the size with its
// progress, "Uploaded", or why it was refused.

export const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

export function DocumentList({
  documents,
  onRemove,
}: {
  documents: UploadItem[];
  onRemove: (item: UploadItem) => void;
}) {
  if (documents.length === 0) return null;
  return (
    <ul className="claims__files">
      {documents.map((doc) => {
        const refused = doc.state === "refused";
        return (
          <li
            key={doc.key}
            className={cx(
              "claims__file",
              (refused || doc.state === "unfinished") && "claims__file--refused",
            )}
          >
            <span className="claims__file-icon">
              <Icon name="file-text" size={20} />
            </span>
            <div className="claims__file-text">
              <span className="claims__file-name">{doc.name}</span>
              {refused ? (
                <span className="claims__file-error">{doc.message}</span>
              ) : doc.state === "unfinished" ? (
                <span className="claims__file-error">This upload didn't finish</span>
              ) : (
                <span className="claims__file-meta">
                  {megabytes(doc.sizeBytes)} ·{" "}
                  {doc.state === "uploading"
                    ? `Uploading ${Math.round(doc.progress * 100)}%`
                    : "Uploaded"}
                </span>
              )}
              {doc.state === "uploading" ? (
                <ProgressBar value={doc.progress} label={`Uploading ${doc.name}`} />
              ) : null}
              {doc.state === "ready" && doc.message ? (
                <span className="claims__file-error">{doc.message}</span>
              ) : null}
            </div>
            {doc.state === "uploading" ? null : (
              <IconButton
                icon="x"
                size="sm"
                variant="secondary"
                label={`${refused ? "Dismiss" : "Remove"} ${doc.name}`}
                onClick={() => onRemove(doc)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
