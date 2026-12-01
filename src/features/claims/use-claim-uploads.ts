import { useEffect, useRef, useState } from "react";

import { UploadError, uploadFile } from "#/features/uploads/client";
import type { MyClaimFile } from "#/server/data/files";
import type { FileKind } from "#/server/db/schema/values";
import { KIND_LIMITS } from "#/server/uploads/limits";

import { claimUploadDeps, listMyClaimFilesFn, removeClaimFileFn } from "./server";

// Step 3's photos and documents (6.5, decision 5), on the 4.10 upload helper unchanged. Files are
// uploaded one at a time; after each batch the server's list is read again, so a row left
// `pending` by a failed upload, or a file another tab added, shows with the server's truth.

export type ClaimFileKind = Extract<FileKind, "claim_photo" | "claim_document">;

export interface UploadItem {
  key: string;
  fileId: string | null;
  kind: ClaimFileKind;
  /** The picked file's name, or "Photo 3" / "Document 2" for a stored one (names aren't stored) */
  name: string;
  sizeBytes: number;
  state: "uploading" | "ready" | "refused" | "unfinished";
  /** 0 to 1 while uploading */
  progress: number;
  message: string | null;
  thumbUrl: string | null;
  /** This browser's own preview of a picked photo, until the page is left */
  previewUrl: string | null;
}

const SOMETHING_WRONG = "Something went wrong. Please try again.";

/** Items that hold a place against the kind's limit: the server counts pending and ready rows */
export const counts = (item: UploadItem) => item.state !== "refused";

const storedName = (kind: ClaimFileKind, n: number) =>
  `${kind === "claim_photo" ? "Photo" : "Document"} ${n}`;

function fromServer(files: MyClaimFile[], known: Map<string, UploadItem>): UploadItem[] {
  const seen: Record<ClaimFileKind, number> = { claim_photo: 0, claim_document: 0 };
  return files
    .filter((f): f is MyClaimFile & { kind: ClaimFileKind } => f.kind !== "review_photo")
    .map((f) => {
      seen[f.kind] += 1;
      const local = known.get(f.id);
      const state =
        f.status === "ready" ? "ready" : f.status === "pending" ? "unfinished" : "refused";
      return {
        key: f.id,
        fileId: f.id,
        kind: f.kind,
        name: local?.name ?? storedName(f.kind, seen[f.kind]),
        sizeBytes: local?.sizeBytes ?? f.sizeBytes,
        state,
        progress: state === "ready" ? 1 : 0,
        message: state === "refused" ? (local?.message ?? KIND_LIMITS[f.kind].typeMessage) : null,
        thumbUrl: f.thumbUrl,
        previewUrl: local?.previewUrl ?? null,
      };
    });
}

export function useClaimUploads(claimId: string, initial: MyClaimFile[]) {
  const [items, setItems] = useState<UploadItem[]>(() => fromServer(initial, new Map()));
  const latest = useRef(items);
  latest.current = items;
  const counter = useRef(0);

  // Object URLs for previews last until the page is left
  useEffect(
    () => () => {
      for (const item of latest.current) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    },
    [],
  );

  const update = (key: string, change: Partial<UploadItem>) =>
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)));

  /** Re-reads the server's list, keeping this page's names, previews and refusals */
  async function refresh() {
    const files = await listMyClaimFilesFn({ data: { claimId } }).catch(() => null);
    if (!files) return;
    setItems((list) => {
      const known = new Map(list.filter((i) => i.fileId).map((i) => [i.fileId!, i]));
      const local = list.filter((i) => !i.fileId && i.state === "refused");
      return [...fromServer(files, known), ...local];
    });
  }

  async function add(kind: ClaimFileKind, picked: File[]) {
    const rule = KIND_LIMITS[kind];
    const free = rule.maxCount - latest.current.filter((i) => i.kind === kind && counts(i)).length;
    const batch = picked.map((file, index) => ({
      file,
      item: {
        key: `local-${++counter.current}`,
        fileId: null,
        kind,
        name: file.name,
        sizeBytes: file.size,
        state: index < free ? "uploading" : "refused",
        progress: 0,
        message: index < free ? null : rule.countMessage,
        thumbUrl: null,
        previewUrl: index < free && rule.image ? URL.createObjectURL(file) : null,
      } satisfies UploadItem,
    }));
    setItems((list) => [...list, ...batch.map((b) => b.item)]);

    for (const { file, item } of batch) {
      if (item.state !== "uploading") continue;
      try {
        const result = await uploadFile(
          file,
          { kind, parentId: claimId },
          claimUploadDeps,
          (progress) => update(item.key, { progress }),
        );
        update(item.key, {
          fileId: result.fileId,
          state: result.status === "ready" ? "ready" : "refused",
          progress: 1,
          message: result.status === "ready" ? null : (result.message ?? rule.typeMessage),
        });
      } catch (caught) {
        update(item.key, {
          state: "refused",
          message: caught instanceof UploadError ? caught.message : SOMETHING_WRONG,
        });
      }
    }
    await refresh();
  }

  async function remove(item: UploadItem) {
    if (item.fileId) {
      const result = await removeClaimFileFn({ data: { fileId: item.fileId } }).catch(() => null);
      if (!result?.ok) {
        update(item.key, { message: result?.error.message ?? SOMETHING_WRONG });
        return;
      }
    }
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    setItems((list) => list.filter((i) => i.key !== item.key));
  }

  return {
    photos: items.filter((i) => i.kind === "claim_photo"),
    documents: items.filter((i) => i.kind === "claim_document"),
    busy: items.some((i) => i.state === "uploading"),
    add,
    remove,
  };
}
