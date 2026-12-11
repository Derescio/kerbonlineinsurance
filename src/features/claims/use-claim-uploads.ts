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
  /** When the server made it ready: the claim page's "Added {day}" (6.6) */
  confirmedAt: Date | null;
}

const SOMETHING_WRONG = "Something went wrong. Please try again.";
const REFRESH_FAILED = "We couldn’t refresh your files. Reload the page to see them.";

/** Items that hold a place against the kind's limit: the server counts pending and ready rows */
export const counts = (item: UploadItem) => item.state !== "refused";

/**
 * A stored PDF's name: its place among the claim's documents and the claim's reference
 * (Damion, 1 Dec 2026). Filenames aren't stored (4.10, decision 18), so the name is the same before
 * and after a reload, on step 3 and on Review.
 */
export const documentName = (reference: string, n: number) => `Document_${n}_${reference}`;

function fromServer(
  files: MyClaimFile[],
  known: Map<string, UploadItem>,
  reference: string,
  readyOnly: boolean,
): UploadItem[] {
  const seen: Record<ClaimFileKind, number> = { claim_photo: 0, claim_document: 0 };
  return (
    files
      .filter((f): f is MyClaimFile & { kind: ClaimFileKind } => f.kind !== "review_photo")
      // A sent claim's unfinished and refused rows can't be removed, so aren't shown (6.6)
      .filter((f) => !readyOnly || f.status === "ready")
      .map((f) => {
        seen[f.kind] += 1;
        const local = known.get(f.id);
        const state =
          f.status === "ready" ? "ready" : f.status === "pending" ? "unfinished" : "refused";
        return {
          key: f.id,
          fileId: f.id,
          kind: f.kind,
          name:
            f.kind === "claim_document"
              ? documentName(reference, seen[f.kind])
              : (local?.name ?? `Photo ${seen[f.kind]}`),
          sizeBytes: local?.sizeBytes ?? f.sizeBytes,
          state,
          progress: state === "ready" ? 1 : 0,
          message: state === "refused" ? (local?.message ?? KIND_LIMITS[f.kind].typeMessage) : null,
          thumbUrl: f.thumbUrl,
          previewUrl: local?.previewUrl ?? null,
          confirmedAt: f.confirmedAt,
        };
      })
  );
}

export function useClaimUploads(
  claimId: string,
  reference: string,
  initial: MyClaimFile[],
  { readyOnly = false }: { readyOnly?: boolean } = {},
) {
  const [items, setItems] = useState<UploadItem[]>(() =>
    fromServer(initial, new Map(), reference, readyOnly),
  );
  const latest = useRef(items);
  latest.current = items;
  const counter = useRef(0);
  // Batches still uploading: the list is re-read only once the last one ends, so a refresh never
  // replaces a tile another batch is still filling (checkpoint review)
  const active = useRef(0);
  const refreshing = useRef(false);
  const again = useRef(false);
  const removing = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);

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
    // A batch uploading re-reads when it ends; a read already running is asked to go again
    if (active.current > 0) return;
    if (refreshing.current) {
      again.current = true;
      return;
    }
    refreshing.current = true;
    const files = await listMyClaimFilesFn({ data: { claimId } }).catch(() => null);
    refreshing.current = false;
    if (again.current) {
      again.current = false;
      void refresh();
      return;
    }
    // A batch that started during the read would lose its tiles to this list (final review)
    if (active.current > 0) return;
    if (!files) {
      setError(REFRESH_FAILED);
      return;
    }
    setError((current) => (current === REFRESH_FAILED ? null : current));
    setItems((list) => {
      const known = new Map(list.filter((i) => i.fileId).map((i) => [i.fileId!, i]));
      // A sent claim's list leaves out refused rows, so this page keeps its own refusals until
      // they're dismissed
      const local = list.filter((i) => i.state === "refused" && (!i.fileId || readyOnly));
      return [...fromServer(files, known, reference, readyOnly), ...local];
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
        confirmedAt: null,
      } satisfies UploadItem,
    }));
    setItems((list) => [...list, ...batch.map((b) => b.item)]);

    active.current += 1;
    for (const { file, item } of batch) {
      if (item.state !== "uploading") continue;
      // The row's id as soon as the server makes it, so a failed PUT's pending row replaces this
      // tile on the re-read instead of showing beside it
      let ticketId: string | null = null;
      const deps = {
        ...claimUploadDeps,
        createUpload: async (input: Parameters<typeof claimUploadDeps.createUpload>[0]) => {
          const created = await claimUploadDeps.createUpload(input);
          if (created.ok) ticketId = created.data.fileId;
          return created;
        },
      };
      try {
        const result = await uploadFile(file, { kind, parentId: claimId }, deps, (progress) =>
          update(item.key, { progress }),
        );
        update(item.key, {
          fileId: result.fileId,
          state: result.status === "ready" ? "ready" : "refused",
          progress: 1,
          message: result.status === "ready" ? null : (result.message ?? rule.typeMessage),
        });
      } catch (caught) {
        update(item.key, {
          fileId: ticketId,
          state: "refused",
          message: caught instanceof UploadError ? caught.message : SOMETHING_WRONG,
        });
      }
    }
    active.current -= 1;
    await refresh();
  }

  async function remove(item: UploadItem) {
    if (removing.current.has(item.key)) return;
    if (item.fileId) {
      removing.current.add(item.key);
      setError(null);
      const result = await removeClaimFileFn({ data: { fileId: item.fileId } }).catch(() => null);
      removing.current.delete(item.key);
      if (!result?.ok) {
        setError(result?.error.message ?? SOMETHING_WRONG);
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
    error,
    add,
    remove,
    /** Clears a refused tile from this page only: a sent claim's rows can't be removed (6.6) */
    dismiss: (item: UploadItem) => {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      setItems((list) => list.filter((i) => i.key !== item.key));
    },
    /** Signed thumbnail links last 5 minutes: a broken one asks for fresh links */
    refresh: () => void refresh(),
  };
}
