import { useState } from "react";

import type { ValidationFailure, WriteResult } from "#/lib/validation";
import { useIdempotencyKey, writeOutcome } from "#/lib/writes";

import { NOT_FRESH, STAFF_CHANGED } from "../types";

// One staff change from a dialog (6.8b, decision 8). The key rotates after a definite answer
// (done, changed or refused), never after "Confirm it's you" or a network failure, so the retry
// is the same request.

export interface WriteHandlers<T> {
  done: (data: T) => void;
  /** STAFF_CHANGED: the page was stale */
  changed: () => void;
  /** A refusal to show in the dialog: a guard's sentence, field errors or a failed send */
  refused: (error: ValidationFailure) => void;
}

export function useStaffWrite(scope: string, confirmFresh: (retry: () => void) => void) {
  const key = useIdempotencyKey(scope);
  const [busy, setBusy] = useState(false);

  async function run<T>(
    send: (idempotencyKey: string) => Promise<WriteResult<T>>,
    on: WriteHandlers<T>,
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
      if (result.error.message === STAFF_CHANGED) on.changed();
      else on.refused(result.error);
    } catch (error) {
      const outcome = writeOutcome(error);
      if (outcome.kind === "sign_in") {
        window.location.assign("/login?redirect=%2Fadmin%2Fusers");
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
