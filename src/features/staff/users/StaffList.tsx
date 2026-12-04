import { useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Alert } from "#/components/feedback/Alert";
import { useToast } from "#/components/feedback/Toaster";
import { ConfirmDialog } from "#/features/auth/two-factor/ConfirmDialog";
import { longDate } from "#/features/claims/claim-page-model";

import {
  ROLE_LABELS,
  STAFF_CHANGED,
  type StaffActions,
  type StaffListing,
  type StaffMember,
  type StaffStatus,
} from "../types";
import { AddStaffDialog, ROLE_ORDER } from "./AddStaffDialog";
import { ConfirmStaffDialog } from "./ConfirmStaffDialog";
import { RolesDialog } from "./RolesDialog";
import "./staff-users.css";

// The staff page (6.8b, decisions 1–7; frames 344:14651 to 344:17255). Shared UI: the route passes
// the listing and the server calls in.

const TABS: { status: StaffStatus; label: string }[] = [
  { status: "active", label: "Active" },
  { status: "deactivated", label: "Deactivated" },
];

type Open =
  | { kind: "add" }
  | { kind: "roles" | "deactivate" | "reactivate"; member: StaffMember }
  | null;

export function StaffList({
  status,
  listing,
  actions,
  onChanged,
}: {
  status: StaffStatus;
  listing: StaffListing;
  actions: StaffActions;
  /** Re-reads the listing and the counts */
  onChanged: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState<Open>(null);
  const [stale, setStale] = useState(false);
  /** The change to send again once "Confirm it's you" is done */
  const [retry, setRetry] = useState<(() => void) | null>(null);

  const close = () => setOpen(null);
  const confirmFresh = (again: () => void) => setRetry(() => again);
  const changed = () => {
    setStale(false);
    onChanged();
  };
  const memberFor = (kind: "roles" | "deactivate" | "reactivate") =>
    open && open.kind === kind ? open.member : null;

  return (
    <section className="staff-users" aria-labelledby="staff-users-title">
      <div className="staff-users__head">
        <h1 id="staff-users-title" className="staff-users__title">
          Staff
        </h1>
        <Button onClick={() => setOpen({ kind: "add" })}>Add staff</Button>
      </div>

      <nav className="staff-users__tabs" aria-label="Staff status">
        <ul>
          {TABS.map((tab) => (
            <li key={tab.status}>
              <a
                href={`/admin/users?status=${tab.status}`}
                className="staff-users__tab"
                aria-current={tab.status === status ? "page" : undefined}
              >
                {tab.label} <span className="staff-users__count">{listing.counts[tab.status]}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {stale && (
        <Alert
          tone="danger"
          announce
          action={
            <Button variant="secondary" size="sm" onClick={changed}>
              Reload
            </Button>
          }
        >
          {STAFF_CHANGED}
        </Alert>
      )}

      {listing.members.length === 0 ? (
        <div className="staff-users__empty">
          <p>No deactivated staff.</p>
        </div>
      ) : (
        <ul className="staff-users__list">
          {listing.members.map((member) => (
            <StaffRow
              key={member.userId}
              member={member}
              onOpen={(kind) => setOpen({ kind, member })}
            />
          ))}
        </ul>
      )}

      <AddStaffDialog
        open={open?.kind === "add"}
        add={actions.add}
        confirmFresh={confirmFresh}
        onClose={close}
        onAdded={(sentence) => toast({ tone: "success", title: sentence })}
        onChanged={changed}
      />
      <RolesDialog
        member={memberFor("roles")}
        changeRoles={actions.changeRoles}
        confirmFresh={confirmFresh}
        onClose={close}
        onChanged={changed}
        onStale={() => setStale(true)}
      />
      {(["deactivate", "reactivate"] as const).map((mode) => (
        <ConfirmStaffDialog
          key={mode}
          mode={mode}
          member={memberFor(mode)}
          actions={actions}
          confirmFresh={confirmFresh}
          onClose={close}
          onChanged={changed}
          onStale={() => setStale(true)}
        />
      ))}
      <ConfirmDialog
        open={retry !== null}
        description="Enter the 6-digit code from your authenticator app to change who is staff."
        onCancel={() => setRetry(null)}
        onConfirmed={() => {
          const again = retry;
          setRetry(null);
          again?.();
        }}
      />
    </section>
  );
}

function StaffRow({
  member,
  onOpen,
}: {
  member: StaffMember;
  onOpen: (kind: "roles" | "deactivate" | "reactivate") => void;
}) {
  const dates = member.deactivatedAt
    ? `Started ${longDate(member.startedAt)} · Deactivated ${longDate(member.deactivatedAt)}`
    : `Started ${longDate(member.startedAt)}`;
  return (
    <li className="staff-row">
      <div className="staff-row__who">
        <p className="staff-row__name">
          <span>{member.displayName}</span>
          {member.isYou && <Badge tone="success">You</Badge>}
        </p>
        <p className="staff-row__line">
          {member.staffCode} · {member.email}
        </p>
        <p className="staff-row__line">{dates}</p>
      </div>
      <div className="staff-row__roles">
        {member.deactivatedAt && <Badge tone="neutral">Deactivated</Badge>}
        {ROLE_ORDER.filter((role) => member.roles.includes(role)).map((role) => (
          <Badge key={role} tone={role === "admin" ? "success" : "neutral"}>
            {ROLE_LABELS[role]}
          </Badge>
        ))}
      </div>
      <div className="staff-row__actions">
        {/* Their rows on the audit log (6.8c, decision 10) */}
        <a
          className="staff-row__activity"
          href={`/admin/audit?person=${encodeURIComponent(member.userId)}`}
        >
          View activity
        </a>
        {member.deactivatedAt ? (
          <Button variant="secondary" size="sm" onClick={() => onOpen("reactivate")}>
            Reactivate
          </Button>
        ) : (
          <>
            <Button variant="secondary" size="sm" onClick={() => onOpen("roles")}>
              Change roles
            </Button>
            {!member.isYou && (
              <Button variant="secondary" size="sm" onClick={() => onOpen("deactivate")}>
                Deactivate
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
}
