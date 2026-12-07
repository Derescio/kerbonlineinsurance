import { useState } from "react";

import type { ValidationFailure, WriteResult } from "#/lib/validation";
import { useIdempotencyKey, writeOutcome } from "#/lib/writes";

import { NOT_FRESH } from "../types";
import { CLAIM_CHANGED } from "./types";

// One staff claim write (6.10, decisions 17 and 22), as 6.8b's useStaffWrite: the key rotates
// after a definite answer, never after "Confirm it's you" or a network failure, so the retry is
// the same request.

export interface ClaimWriteHandlers<T> {
  done: (data: T) => void;
  /** CLAIM_CHANGED: the page was stale */
  changed: () => void;
  /** A refusal to show where the write was made: a sentence or field errors */
  refused: (error: ValidationFailure) => void;
}

export function useClaimWrite(scope: string, confirmFresh: (retry: () => void) => void) {
  const key = useIdempotencyKey(scope);
  const [busy, setBusy] = useState(false);

  async function run<T>(
    send: (idempotencyKey: string) => Promise<WriteResult<T>>,
    on: ClaimWriteHandlers<T>,
  ): Promise<void> {
    setBusy(true);
    try {
      const result = await send(key.key);
      if (result.ok) {
        key.rotate();
        on.done(result.data);
        return;
      }
      if (result.error.message === NOT_FRESH) {
        confirmFresh(() => void run(send, on));
        return;
      }
      key.rotate();
      if (result.error.message === CLAIM_CHANGED) on.changed();
      else on.refused(result.error);
    } catch (error) {
      const outcome = writeOutcome(error);
      if (outcome.kind === "sign_in") {
        window.location.assign(`/login?redirect=${encodeURIComponent(window.location.pathname)}`);
        return;
      }
      if (outcome.rotateKey) key.rotate();
      on.refused({ code: "VALIDATION", message: outcome.message, fields: {} });
    } finally {
      setBusy(false);
    }
  }

  return { run, busy };
}
