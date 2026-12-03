import { useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { Input } from "#/components/forms/Input";
import { staffRoles, type StaffRole } from "#/server/db/schema/values";

import { ROLE_LABELS, type StaffActions } from "../types";
import { RoleChoices } from "./RoleChoices";
import { useStaffWrite } from "./use-staff-write";

// Add staff (6.8b, decision 3; frames 344:15244, 344:15308 and 344:16944)

type Fields = Partial<Record<"email" | "displayName" | "roles", string>>;

export const CHOOSE_A_ROLE = "Choose at least one role.";

/** Admin first, as the frames show; later roles (6.12) follow */
export const ROLE_ORDER: readonly StaffRole[] = [
  "admin",
  ...staffRoles.filter((role) => role !== "admin"),
];

/** "Claims handler", or "Admin and Claims handler" */
export const roleWords = (roles: readonly StaffRole[]) =>
  ROLE_ORDER.filter((r) => roles.includes(r))
    .map((r) => ROLE_LABELS[r])
    .join(" and ");

export function AddStaffDialog({
  open,
  add,
  confirmFresh,
  onClose,
  onAdded,
  onChanged,
}: {
  open: boolean;
  add: StaffActions["add"];
  confirmFresh: (retry: () => void) => void;
  onClose: () => void;
  /** The toast's sentence: "Sam Patel added as Claims handler (H-004)" */
  onAdded: (sentence: string) => void;
  onChanged: () => void;
}) {
  const write = useStaffWrite("staff.add", confirmFresh);
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [fields, setFields] = useState<Fields>({});
  const [failure, setFailure] = useState<string | null>(null);

  // Each opening starts clean, with focus on Email (the Dialog's effect has opened it by now)
  useEffect(() => {
    if (!open) return;
    setEmail("");
    setName("");
    setRoles([]);
    setFields({});
    setFailure(null);
    emailRef.current?.focus();
  }, [open]);

  function check(input: { email: string; displayName: string }): Fields {
    const found: Fields = {};
    if (!input.email) found.email = "Enter their email.";
    if (!input.displayName) found.displayName = "Enter a display name.";
    else if (input.displayName.length > 40) found.displayName = "Use 40 characters or fewer.";
    if (roles.length === 0) found.roles = CHOOSE_A_ROLE;
    return found;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const input = { email: email.trim(), displayName: name.trim(), roles };
    const found = check(input);
    setFields(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    void write.run((key) => add(input, key), {
      done: (data) => {
        onAdded(`${input.displayName} added as ${roleWords(data.roles)} (${data.staffCode})`);
        onClose();
        onChanged();
      },
      changed: () => {
        onClose();
        onChanged();
      },
      refused: (error) => {
        setFields(error.fields as Fields);
        if (Object.keys(error.fields).length === 0) setFailure(error.message);
      },
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add staff"
      description="They need a Kerb account with a confirmed email. They'll set up two-factor the first time they open a staff page."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={write.busy}>
            Cancel
          </Button>
          <Button type="submit" form="add-staff" loading={write.busy}>
            Add staff
          </Button>
        </>
      }
    >
      {open && (
        <form id="add-staff" className="staff-form" onSubmit={submit} noValidate>
          {failure && (
            <Alert tone="danger" announce>
              {failure}
            </Alert>
          )}
          <Input
            ref={emailRef}
            label="Email"
            type="email"
            autoComplete="off"
            value={email}
            error={fields.email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            label="Display name"
            value={name}
            hint="Customers see this, e.g. Sam from Kerb claims."
            error={fields.displayName}
            onChange={(e) => setName(e.target.value)}
          />
          <RoleChoices roles={roles} error={fields.roles} onChange={setRoles} />
        </form>
      )}
    </Dialog>
  );
}
