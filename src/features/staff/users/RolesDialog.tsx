import { useEffect, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import type { StaffRole } from "#/server/db/schema/values";

import type { StaffActions, StaffMember } from "../types";
import { CHOOSE_A_ROLE } from "./AddStaffDialog";
import { RoleChoices } from "./RoleChoices";
import { useStaffWrite } from "./use-staff-write";

// Change roles (6.8b, decisions 4 and 7; frames 344:15436, 344:15500 and 344:15564)

export function RolesDialog({
  member,
  changeRoles,
  confirmFresh,
  onClose,
  onChanged,
  onStale,
}: {
  member: StaffMember | null;
  changeRoles: StaffActions["changeRoles"];
  confirmFresh: (retry: () => void) => void;
  onClose: () => void;
  onChanged: () => void;
  onStale: () => void;
}) {
  const [shown, setShown] = useState<StaffMember | null>(member);
  if (member && member !== shown) setShown(member);
  const write = useStaffWrite(`staff.roles:${shown?.userId ?? ""}`, confirmFresh);
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!member) return;
    setRoles(member.roles);
    setError(undefined);
    setFailure(null);
  }, [member]);

  function save() {
    if (!member) return;
    if (roles.length === 0) {
      setError(CHOOSE_A_ROLE);
      return;
    }
    setFailure(null);
    const input = { userId: member.userId, seenRoles: member.roles, roles };
    void write.run((key) => changeRoles(input, key), {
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
      title={shown ? `Change ${shown.displayName}'s roles` : ""}
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={write.busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={write.busy}>
            Save roles
          </Button>
        </>
      }
    >
      {member && (
        <div className="staff-form">
          {failure && (
            <Alert tone="danger" announce>
              {failure}
            </Alert>
          )}
          <RoleChoices
            roles={roles}
            error={error}
            lockAdmin={member.isYou && member.roles.includes("admin")}
            onChange={(next) => {
              setRoles(next);
              setError(undefined);
            }}
          />
        </div>
      )}
    </Dialog>
  );
}
