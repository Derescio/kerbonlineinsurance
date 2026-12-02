import { useEffect, useRef, useState } from "react";

import type { MyReview } from "#/server/data/reviews";
import { KIND_LIMITS } from "#/server/uploads/limits";

// A review's photos (6.7, decision 6). A review_photo needs a pending review as its parent, so
// changes are staged here until the review saves: picked photos wait, and stored ones marked for
// removal stay until then. `flush` removes first (the server counts every photo against the
// limit of 3) and then uploads, one at a time. A failed photo keeps its file for "Try again".

export interface PhotoDeps {
  /** Uploads one photo to the review; throws with the sentence to show when it fails */
  upload: (
    file: File,
    reviewId: string,
    onProgress: (fraction: number) => void,
  ) => Promise<{ fileId: string }>;
  /** Removes a stored photo; false when the server refused */
  remove: (fileId: string) => Promise<boolean>;
}

export interface PhotoTile {
  key: string;
  fileId: string | null;
  file: File | null;
  name: string;
  state: "stored" | "picked" | "uploading" | "failed";
  progress: number;
  thumbUrl: string | null;
  previewUrl: string | null;
  message: string | null;
}

export const PHOTO_MAX = KIND_LIMITS.review_photo.maxCount;
const UPLOAD_FAILED = "This photo didn’t upload.";

export function useReviewPhotos(initial: MyReview["photos"], deps: PhotoDeps) {
  const [tiles, setTiles] = useState<PhotoTile[]>(() =>
    initial.map((photo, index) => ({
      key: photo.id,
      fileId: photo.id,
      file: null,
      name: `Photo ${index + 1}`,
      state: "stored",
      progress: 1,
      thumbUrl: photo.thumbUrl,
      previewUrl: null,
      message: null,
    })),
  );
  const [removed, setRemoved] = useState<string[]>([]);
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  // Removals the server refused at the last save: they count as failures until one succeeds
  const [removalFailures, setRemovalFailures] = useState(0);
  const latest = useRef(tiles);
  latest.current = tiles;
  const removedRef = useRef(removed);
  removedRef.current = removed;
  const reviewId = useRef<string | null>(null);
  const counter = useRef(0);

  // Previews last until the page is left
  useEffect(
    () => () => {
      for (const tile of latest.current) if (tile.previewUrl) URL.revokeObjectURL(tile.previewUrl);
    },
    [],
  );

  const update = (key: string, change: Partial<PhotoTile>) => {
    latest.current = latest.current.map((t) => (t.key === key ? { ...t, ...change } : t));
    setTiles(latest.current);
  };

  function pick(files: File[]) {
    const room = PHOTO_MAX - latest.current.length;
    setLimitMessage(files.length > room ? KIND_LIMITS.review_photo.countMessage : null);
    const added = files.slice(0, Math.max(0, room)).map((file): PhotoTile => ({
      key: `picked-${(counter.current += 1)}`,
      fileId: null,
      file,
      name: file.name,
      state: "picked",
      progress: 0,
      thumbUrl: null,
      previewUrl: URL.createObjectURL(file),
      message: null,
    }));
    latest.current = [...latest.current, ...added];
    setTiles(latest.current);
  }

  function remove(tile: PhotoTile) {
    setLimitMessage(null);
    if (tile.previewUrl) URL.revokeObjectURL(tile.previewUrl);
    latest.current = latest.current.filter((t) => t.key !== tile.key);
    setTiles(latest.current);
    if (tile.state === "stored" && tile.fileId) setRemoved((old) => [...old, tile.fileId!]);
  }

  async function uploadOne(tile: PhotoTile, id: string): Promise<boolean> {
    update(tile.key, { state: "uploading", progress: 0, message: null });
    try {
      const { fileId } = await deps.upload(tile.file!, id, (progress) =>
        update(tile.key, { progress }),
      );
      update(tile.key, { state: "stored", fileId, progress: 1 });
      return true;
    } catch (error) {
      const message = error instanceof Error && error.name === "UploadError" ? error.message : null;
      update(tile.key, { state: "failed", message: message ?? UPLOAD_FAILED });
      return false;
    }
  }

  /** After the review saved: removals, then uploads. Resolves with how many photos failed */
  async function flush(id: string): Promise<{ failed: number }> {
    reviewId.current = id;
    let failed = 0;
    let removalsFailed = 0;
    for (const fileId of removedRef.current) {
      if (await deps.remove(fileId).catch(() => false)) {
        setRemoved((old) => old.filter((f) => f !== fileId));
      } else {
        removalsFailed += 1;
      }
    }
    setRemovalFailures(removalsFailed);
    failed += removalsFailed;
    for (const tile of latest.current.filter((t) => t.state === "picked" || t.state === "failed")) {
      if (!(await uploadOne(tile, id))) failed += 1;
    }
    return { failed };
  }

  /** "Try again" on one failed photo, to the review it was saved with */
  async function retry(tile: PhotoTile): Promise<boolean> {
    if (!reviewId.current) return false;
    return uploadOne(tile, reviewId.current);
  }

  const failedCount = tiles.filter((t) => t.state === "failed").length + removalFailures;
  const busy = tiles.some((t) => t.state === "uploading");
  return { tiles, pick, remove, flush, retry, failedCount, busy, limitMessage };
}

export type ReviewPhotos = ReturnType<typeof useReviewPhotos>;
