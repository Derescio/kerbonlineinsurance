import { useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";

import { datasetPhrase, monthLabel, rowsLabel } from "./format";
import type { ImportActions, ImportBatchLine } from "./types";

// Withdraw a month of one dataset (6.12, decision 21; frame 393:26047)

export function WithdrawDialog({
  line,
  period,
  withdraw,
  onClose,
  onWithdrawn,
  onStale,
}: {
  line: ImportBatchLine | null;
  period: string;
  withdraw: ImportActions["withdraw"];
  onClose: () => void;
  onWithdrawn: (sentence: string) => void;
  /** The batch changed meanwhile: read the list again, so a second try sends what it is now */
  onStale: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const what = line ? `${datasetPhrase(line.dataset)} for ${monthLabel(period)}` : "";

  function close() {
    setError(null);
    onClose();
  }

  async function confirm() {
    if (!line) return;
    setBusy(true);
    setError(null);
    const result = await withdraw(line.id, line.updatedAt);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      onStale();
      return;
    }
    onWithdrawn(`Withdrawn: ${datasetPhrase(line.dataset)}, ${monthLabel(period)}`);
    close();
  }

  return (
    <Dialog
      open={line !== null}
      onClose={close}
      size="sm"
      title={`Withdraw ${what}?`}
      description={
        line
          ? `The ${rowsLabel(line.rows)} will be removed from the pipeline at its next run. To put data back, upload the month again.`
          : undefined
      }
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} onClick={confirm}>
            Withdraw
          </Button>
        </>
      }
    >
      {error && (
        <Alert tone="danger" announce>
          {error}
        </Alert>
      )}
    </Dialog>
  );
}
