import { Checkbox } from "#/components/forms/Checkbox";
import { RadioGroup } from "#/components/forms/RadioGroup";
import { staffRoles, type StaffRole } from "#/server/db/schema/values";

import { ROLE_LABELS } from "../types";

// The roles as checkboxes (6.8b brief, frames 344:15244 and 344:15436). RadioGroup is only the
// fieldset, legend and message, so it serves checkboxes too. 6.12's data_uploader joins by itself.

const ROLE_DESCRIPTIONS: Record<StaffRole, string> = {
  claims_handler: "Works on claims and referrals",
  admin: "Manages reviews, staff and the audit log",
  data_uploader:
    "Uploads marketing data for the pipeline. Can’t see claims, referrals or customers.",
};

export const OWN_ADMIN = "You can't remove your own admin access.";

export function RoleChoices({
  roles,
  error,
  lockAdmin = false,
  onChange,
}: {
  roles: StaffRole[];
  error?: string;
  /** Your own row: the Admin box stays ticked (decision 7) */
  lockAdmin?: boolean;
  onChange: (roles: StaffRole[]) => void;
}) {
  return (
    <RadioGroup legend="Roles" error={error}>
      {staffRoles.map((role) => {
        const locked = lockAdmin && role === "admin";
        return (
          <Checkbox
            key={role}
            name="roles"
            value={role}
            label={ROLE_LABELS[role]}
            description={locked ? OWN_ADMIN : ROLE_DESCRIPTIONS[role]}
            checked={roles.includes(role)}
            disabled={locked}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? staffRoles.filter((r) => r === role || roles.includes(r))
                  : roles.filter((r) => r !== role),
              )
            }
          />
        );
      })}
    </RadioGroup>
  );
}
