import { useRef } from "react";

import { Button } from "#/components/actions/Button";
import { IconButton } from "#/components/actions/IconButton";
import { ProgressBar } from "#/features/claims/PhotoGrid";
import { IMAGE_INPUT_TYPES } from "#/server/uploads/limits";

import { PHOTO_MAX, type ReviewPhotos as Photos } from "./use-review-photos";

// The photo section of the review form (6.7; Figma 321:8360, failure 319:10686): up to 3 tiles,
// each removable; a tile that failed after the review saved has its own "Try again".

const ACCEPT = IMAGE_INPUT_TYPES.join(",");

export function ReviewPhotos({ photos }: { photos: Photos }) {
  const input = useRef<HTMLInputElement>(null);
  const { tiles, failedCount, limitMessage } = photos;
  const uploaded = tiles.filter((t) => t.state === "stored").length;

  return (
    <div role="group" aria-labelledby="review-photos-label" className="review__field">
      <p id="review-photos-label" className="review__label">
        Photos (optional)
      </p>
      <p className="review__text">Add up to 3 photos</p>
      {tiles.length > 0 ? (
        <ul className="review__photos">
          {tiles.map((tile, index) => {
            const src = tile.previewUrl ?? tile.thumbUrl;
            return (
              <li
                key={tile.key}
                className={
                  tile.state === "failed" ? "review__photo review__photo--failed" : "review__photo"
                }
              >
                <div className="review__photo-frame">
                  {src ? (
                    <img src={src} alt={`Photo ${index + 1}`} className="review__photo-image" />
                  ) : (
                    <span
                      className="review__photo-image"
                      role="img"
                      aria-label={`Photo ${index + 1}`}
                    />
                  )}
                  {tile.state === "uploading" ? (
                    <div className="review__photo-progress">
                      <ProgressBar value={tile.progress} label={`Uploading photo ${index + 1}`} />
                    </div>
                  ) : (
                    <IconButton
                      icon="x"
                      size="sm"
                      variant="secondary"
                      label={`Remove photo ${index + 1}`}
                      className="review__photo-remove"
                      onClick={() => photos.remove(tile)}
                    />
                  )}
                  {tile.state === "failed" ? (
                    <div className="review__photo-retry">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void photos.retry(tile)}
                      >
                        Try again
                      </Button>
                    </div>
                  ) : null}
                </div>
                <span className="review__photo-name">{tile.name}</span>
                {tile.state === "failed" && tile.message ? (
                  <span className="kb-field__error">{tile.message}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {limitMessage ? (
        <p className="kb-field__error" role="alert">
          {limitMessage}
        </p>
      ) : null}
      {tiles.length < PHOTO_MAX ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          iconLeft="camera"
          className="review__photo-add"
          onClick={() => input.current?.click()}
        >
          Add photos
        </Button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        aria-label="Choose photos"
        onChange={(event) => {
          const files = event.target.files;
          if (files && files.length > 0) photos.pick(Array.from(files));
          event.target.value = "";
        }}
      />
      {tiles.length > 0 ? (
        <p className="review__counter review__counter--left">
          {failedCount > 0
            ? `${uploaded} of ${PHOTO_MAX} photos uploaded`
            : `${tiles.length} of ${PHOTO_MAX} photos`}
        </p>
      ) : null}
    </div>
  );
}
