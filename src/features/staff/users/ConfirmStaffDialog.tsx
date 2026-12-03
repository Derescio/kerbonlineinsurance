import { useEffect, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import type { WriteResult } from "#/lib/validation";

import type { StaffActions, StaffMember } from "../types";
import { roleWords } from "./AddStaffDialog";
import { useStaffWrite } from "./use-staff-write";

// Deactivate and Reactivate (6.8b, decisions 5 and 6; frames 344:15628, 344:15692 and 344:17126)

const SIGNED_OUT = "They're signed out now and can't open staff pages.";

export function ConfirmStaffDialog({
  mode,
  member,
  actions,
  confirmFresh,
  onClose,
  onChanged,
  onStale,
}: {
  mode: "deactivate" | "reactivate";
  member: StaffMember | null;
  actions: Pick<StaffActions, "deactivate" | "reactivate" | "openClaimCount">;
  confirmFresh: (retry: () => void) => void;
  onClose: () => void;
  onChanged: () => void;
  onStale: () => void;
}) {
  // The last person shown, so the words stay put while the dialog closes and focus goes back
  const [shown, setShown] = useState<StaffMember | null>(member);
  if (member && member !== shown) setShown(member);
  const write = useStaffWrite(`staff.${mode}:${shown?.userId ?? ""}`, confirmFresh);
  const [claims, setClaims] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    setFailure(null);
    setClaims(null);
    if (!member || mode !== "deactivate") return;
    let current = true;
    actions.openClaimCount(member.userId).then(
      ({ count }) => current && setClaims(count),
      () => current && setClaims(0),
    );
    return () => {
      current = false;
    };
  }, [member, mode, actions]);

  if (!shown) return null;

  const first = shown.displayName.trim().split(/\s+/)[0];
  const claimsLine =
    claims && claims > 0
      ? ` ${first} has ${claims} open ${claims === 1 ? "claim" : "claims"}. They go back to the queue.`
      : "";
  const copy =
    mode === "deactivate"
      ? {
          title: `Deactivate ${shown.displayName}?`,
          text: `${SIGNED_OUT}${claimsLine}`,
          button: "Deactivate",
        }
      : {
          title: `Reactivate ${shown.displayName}?`,
          text: `They get back their roles: ${roleWords(shown.roles)}. Their claims stay in the queue.`,
          button: "Reactivate",
        };

  function confirm() {
    if (!member) return;
    setFailure(null);
    const userId = member.userId;
    const send = (key: string): Promise<WriteResult<unknown>> =>
      mode === "deactivate" ? actions.deactivate(userId, key) : actions.reactivate(userId, key);
    void write.run(send, {
      done: () => {
        onClose();
        onChanged();
      },
      changed: () => {
        onClose();
        onStale();
      },
      refused: (refusal) => setFailure(refusal.message),
    });
  }

  return (
    <Dialog
      open={member !== null}
      onClose={onClose}
      title={copy.title}
      description={copy.text}
      size="sm"
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={write.busy}>
            Cancel
          </Button>
          <Button
            variant={mode === "deactivate" ? "danger" : "primary"}
            onClick={confirm}
            loading={write.busy}
            // The claims line is part of what the admin agrees to, so wait for it
            disabled={mode === "deactivate" && claims === null}
          >
            {copy.button}
          </Button>
        </>
      }
    >
      {failure && (
        <Alert tone="danger" announce>
          {failure}
        </Alert>
      )}
    </Dialog>
  );
}
