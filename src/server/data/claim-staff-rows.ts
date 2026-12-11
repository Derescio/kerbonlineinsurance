import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

import { STAFF_OPEN_STATUSES } from "#/features/claims/status";
import type { SubmittedStatus } from "#/features/claims/status-labels";
import type { StaffClaimCounts, StaffPerson } from "#/features/staff/claims/types";
import { audit } from "#/server/audit/audit";
import { assertNoConflict, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { authUrls } from "#/server/auth/origins";
import type { Db } from "#/server/db/client";
import { claimEvents, claims, customers, staffMembers, users } from "#/server/db/schema";
import type { ClaimDeclineReason } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { queueEmail } from "#/server/jobs/email";

import { claimPagePath, notify } from "./notification-rows";

// What the staff claim writes (6.10) do inside their transaction. Row helpers, not protected
// writes: the permission suite's scan skips *-rows.ts.

const isOpen = inArray(claims.status, [...STAFF_OPEN_STATUSES]);

/** The tabs' and the nav badge's counts: open claims, never the staff member's own (decision 4) */
export async function countsFor(db: Db, actor: Actor): Promise<StaffClaimCounts> {
  const [row] = await db
    .select({
      unassigned: sql<number>`count(*) filter (where ${claims.assignedHandlerId} is null)::int`,
      mine: sql<number>`count(*) filter (where ${claims.assignedHandlerId} = ${actor.userId})::int`,
    })
    .from(claims)
    .where(
      and(isOpen, actor.customerId === null ? undefined : ne(claims.customerId, actor.customerId)),
    );
  return { unassigned: row?.unassigned ?? 0, mine: row?.mine ?? 0 };
}

export interface LockedClaim {
  id: string;
  reference: string;
  status: SubmittedStatus;
  version: number;
  assignedHandlerId: string | null;
  customerId: string;
  customerUserId: string;
  customerEmail: string;
  customerFirstName: string;
}

/** The claim, locked until the write commits; a draft or a missing claim is not found */
export async function lockClaim(tx: Tx, actor: Actor, claimId: string): Promise<LockedClaim> {
  const [row] = await tx
    .select({
      id: claims.id,
      reference: claims.reference,
      status: claims.status,
      version: claims.version,
      assignedHandlerId: claims.assignedHandlerId,
      customerId: claims.customerId,
      customerUserId: customers.userId,
      customerEmail: users.email,
      customerFirstName: customers.firstName,
    })
    .from(claims)
    .innerJoin(customers, eq(customers.id, claims.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .where(and(eq(claims.id, claimId), ne(claims.status, "draft")))
    .for("update", { of: claims });
  if (!row) throw new AuthzError("NOT_FOUND");
  assertNoConflict(actor, row.customerId);
  return { ...row, status: row.status as SubmittedStatus };
}

/** Changes the claim and moves its version on, so an edit from an older view is refused */
export async function bump(
  tx: Tx,
  claim: LockedClaim,
  set: PgUpdateSetSource<typeof claims>,
): Promise<number> {
  const version = claim.version + 1;
  await tx
    .update(claims)
    .set({ ...set, version })
    .where(eq(claims.id, claim.id));
  claim.version = version;
  if (typeof set.status === "string") claim.status = set.status as SubmittedStatus;
  if (set.assignedHandlerId === null || typeof set.assignedHandlerId === "string") {
    claim.assignedHandlerId = set.assignedHandlerId;
  }
  return version;
}

export async function staffPersonOf(tx: Tx, userId: string): Promise<StaffPerson> {
  const [row] = await tx
    .select({ name: staffMembers.displayName, code: staffMembers.staffCode })
    .from(staffMembers)
    .where(eq(staffMembers.userId, userId));
  return row ?? { name: "Staff", code: "H-000" };
}

export const shown = (p: StaffPerson) => `${p.name} (${p.code})`;

export async function internalNote(tx: Tx, claimId: string, note: string, actorUserId: string) {
  const [row] = await tx
    .insert(claimEvents)
    .values({ claimId, type: "note", visibility: "internal", note, actorUserId })
    .returning({ id: claimEvents.id });
  return row!.id;
}

export async function customerEvent(
  tx: Tx,
  e: {
    claimId: string;
    type: string;
    actorUserId: string;
    fromStatus?: string;
    toStatus?: string;
    note?: string;
    reason?: ClaimDeclineReason;
  },
) {
  await tx.insert(claimEvents).values({ ...e, visibility: "customer" });
}

/** How the bell and the email say each status (6.6, decision 15) */
const STATUS_WORDS: Record<SubmittedStatus, string> = {
  received: "received",
  assessing: "being assessed",
  approved: "approved",
  declined: "declined",
  settled: "paid",
};

const claimUrl = (reference: string) =>
  `${authUrls(getAuthEnv()).baseURL}${claimPagePath(reference)}`;

/**
 * A status move the customer sees: the event, the bell (unless the caller writes its own), the
 * email job and the audit row (decisions 10, 24, 25). The caller has locked and checked the claim.
 */
export async function statusChanged(
  tx: Tx,
  claim: LockedClaim,
  to: SubmittedStatus,
  opts: {
    actor: Actor;
    note?: string;
    reason?: ClaimDeclineReason;
    /** Skip the claim.updated bell: Mark as paid writes claim.paid instead */
    ownBell?: boolean;
    set?: PgUpdateSetSource<typeof claims>;
  },
): Promise<void> {
  const from = claim.status;
  await bump(tx, claim, { ...opts.set, status: to });
  await customerEvent(tx, {
    claimId: claim.id,
    type: "status_changed",
    fromStatus: from,
    toStatus: to,
    note: opts.note,
    reason: opts.reason,
    actorUserId: opts.actor.userId,
  });
  if (!opts.ownBell) {
    await notify(tx, {
      userId: claim.customerUserId,
      type: "claim.updated",
      title: "Your claim has an update",
      body: `${claim.reference} is now ${STATUS_WORDS[to]}.`,
      linkPath: claimPagePath(claim.reference),
    });
  }
  await queueEmail(tx, {
    to: claim.customerEmail,
    template: "claim_updated",
    params: {
      name: claim.customerFirstName,
      reference: claim.reference,
      status: from === "declined" && to === "assessing" ? "reopened" : STATUS_WORDS[to],
      url: claimUrl(claim.reference),
    },
    idempotencyKey: `claim-updated:${claim.id}:${claim.version}`,
  });
  await audit(tx, {
    actor: opts.actor,
    action: "claim.status_changed",
    entityId: claim.id,
    changes: opts.reason ? { from, to, reason: opts.reason } : { from, to },
  });
}
