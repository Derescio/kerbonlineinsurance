import { useState } from "react";

import type { ValidationFailure, WriteResult } from "#/lib/validation";
import { useIdempotencyKey, writeOutcome } from "#/lib/writes";

import { NOT_FRESH } from "../types";
import { REFERRAL_DECIDED } from "./types";

// One referral decision (6.11, decision 11), as 6.10's useClaimWrite: the key rotates after a
// definite answer, never after "Confirm it's you" or a network failure, so the retry is the same
// request and makes one decision.

export interface ReferralWriteHandlers<T> {
  done: (data: T) => void;
  /** REFERRAL_DECIDED: someone decided it first */
  decided: () => void;
  refused: (error: ValidationFailure) => void;
}

export function useReferralWrite(scope: string, confirmFresh: (retry: () => void) => void) {
  const key = useIdempotencyKey(scope);
  const [busy, setBusy] = useState(false);

  async function run<T>(
    send: (idempotencyKey: string) => Promise<WriteResult<T>>,
    on: ReferralWriteHandlers<T>,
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
      if (result.error.message === REFERRAL_DECIDED) on.decided();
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
