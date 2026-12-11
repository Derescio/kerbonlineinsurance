import { IconButton } from "#/components/actions/IconButton";

import type { UploadItem } from "./use-claim-uploads";

// The damage photos as square tiles (6.5, decision 3; Figma 293:15424): uploading (a dimmed
// preview with progress), uploaded (the thumbnail and Remove), refused (the message and Dismiss),
// and a row left by an upload that didn’t finish (Remove).

export function PhotoGrid({
  photos,
  onRemove,
  onExpired,
  removable = true,
  caption,
}: {
  photos: UploadItem[];
  onRemove: (item: UploadItem) => void;
  /** A thumbnail's signed link has run out */
  onExpired: () => void;
  /** False on a sent claim (6.6): its photos are a record, so an uploaded tile has no Remove */
  removable?: boolean;
  /** A line under an uploaded tile, e.g. "Added 25 Sep" (6.6) */
  caption?: (item: UploadItem) => string | null;
}) {
  if (photos.length === 0) return null;
  let shown = 0;
  return (
    <ul className="claims__photos">
      {photos.map((photo) => {
        if (photo.state === "refused") {
          return (
            <li key={photo.key} className="claims__tile claims__tile--refused">
              <p className="claims__tile-message">{photo.message}</p>
              <IconButton
                icon="x"
                size="sm"
                variant="secondary"
                label={`Dismiss ${photo.name}`}
                className="claims__tile-action"
                onClick={() => onRemove(photo)}
              />
            </li>
          );
        }
        if (photo.state === "unfinished") {
          return (
            <li key={photo.key} className="claims__tile claims__tile--refused">
              <p className="claims__tile-message">This upload didn’t finish</p>
              <IconButton
                icon="x"
                size="sm"
                variant="secondary"
                label={`Remove ${photo.name}`}
                className="claims__tile-action"
                onClick={() => onRemove(photo)}
              />
            </li>
          );
        }
        shown += 1;
        const src = photo.thumbUrl ?? photo.previewUrl;
        return (
          <li key={photo.key} className="claims__tile">
            {src ? (
              <img
                src={src}
                alt={`Photo ${shown}`}
                className="claims__tile-image"
                onError={photo.thumbUrl ? onExpired : undefined}
              />
            ) : (
              <span className="claims__tile-image" role="img" aria-label={`Photo ${shown}`} />
            )}
            {photo.state === "uploading" ? (
              <div className="claims__tile-progress">
                <span>Uploading {Math.round(photo.progress * 100)}%</span>
                <ProgressBar value={photo.progress} label={`Uploading ${photo.name}`} />
              </div>
            ) : removable ? (
              <IconButton
                icon="x"
                size="sm"
                variant="secondary"
                label={`Remove photo ${shown}`}
                className="claims__tile-action"
                onClick={() => onRemove(photo)}
              />
            ) : null}
            {caption?.(photo) ? (
              <span className="claims__tile-caption">{caption(photo)}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const percent = Math.round(value * 100);
  return (
    <span
      className="claims__bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <span className="claims__bar-fill" style={{ width: `${percent}%` }} />
    </span>
  );
}
