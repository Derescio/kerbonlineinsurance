import { useCallback, useEffect, useState } from "react";

import type { ImportDataset } from "#/server/db/schema/values";
import { UPLOAD_COPY } from "#/server/uploads/limits";

import type { ImportActions, ImportUploadDetail } from "./types";

// One upload from the imports page (6.12, decisions 18 and 19): sending, then the check, polled
// every 2 seconds until it's done. It lives on the page, not in the dialog, so closing the dialog
// doesn't stop it; the page refreshes its list when it's done.

export const POLL_MS = 2000;

export type UploadState =
  | { phase: "idle" }
  | { phase: "sending"; progress: number }
  | { phase: "checking"; uploadId: string }
  | { phase: "done"; detail: ImportUploadDetail }
  /** Refused before the check: the file's field shows why */
  | { phase: "refused"; error: string };

export function useImportUpload(
  actions: Pick<ImportActions, "upload" | "get">,
  onDone: (detail: ImportUploadDetail) => void,
) {
  const [state, setState] = useState<UploadState>({ phase: "idle" });

  const start = useCallback(
    async (file: File, period: string, dataset: ImportDataset | null) => {
      setState({ phase: "sending", progress: 0 });
      // A server call that throws (the network, a 500) is a refusal to try again, never a
      // dialog left sending
      const outcome = await actions
        .upload(file, period, dataset, (progress) => setState({ phase: "sending", progress }))
        .catch(() => ({ error: UPLOAD_COPY.uploadFailed }));
      setState(
        "error" in outcome
          ? { phase: "refused", error: outcome.error }
          : { phase: "checking", uploadId: outcome.uploadId },
      );
    },
    [actions],
  );

  const checkingId = state.phase === "checking" ? state.uploadId : null;
  useEffect(() => {
    if (!checkingId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const detail = await actions.get(checkingId).catch(() => null);
      if (stopped) return;
      if (detail && detail.status !== "checking") {
        setState({ phase: "done", detail });
        onDone(detail);
        return;
      }
      timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // onDone is the page's; a new one each render mustn't restart the poll
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [checkingId, actions]);

  const reset = useCallback(() => setState({ phase: "idle" }), []);
  return { state, start, reset };
}
