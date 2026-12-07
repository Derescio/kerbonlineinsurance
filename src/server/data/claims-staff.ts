import { and, asc, count, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  ALL_CHIPS,
  type ChipKey,
  type ClaimProduct,
  type IncidentType,
} from "#/features/claims/incident";
import { canMove, MOVES, movesFrom, STAFF_OPEN_STATUSES } from "#/features/claims/status";
import type { SubmittedStatus } from "#/features/claims/status-labels";
import { todayIso } from "#/features/quote/schemas/dates";
import {
  ASSIGN_FIRST,
  CLAIM_CHANGED,
  CLAIM_STATUS_FILTERS,
  type AssignableHandler,
  type StaffClaimCounts,
  type StaffClaimFile,
  type StaffClaimPage,
  type StaffClaimView,
  type StaffPerson,
  type TimelineItem,
} from "#/features/staff/claims/types";
import { audit } from "#/server/audit/audit";
import { assertNoConflict, requirePermission, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import {
  claimEvents,
  claimMessages,
  claims,
  claimSettlements,
  claimThirdParties,
  customers,
  files,
  policies,
  staffMembers,
  staffRoles,
  users,
} from "#/server/db/schema";
import { CLAIM_DECLINE_REASONS, type ClaimDeclineReason } from "#/server/db/schema/values";
import { withTx, type Tx } from "#/server/db/tx";
import { getObjectStore } from "#/server/uploads/store";

import {
  bump,
  countsFor,
  internalNote,
  lockClaim,
  shown,
  staffPersonOf,
  statusChanged,
} from "./claim-staff-rows";
import { defineRead, defineWrite, rejected } from "./define";
import { labelsFor, policyTitle } from "./summaries";

// The staff claims console's reads (6.10). Never a draft (decision 3) and never the staff
// member's own claims. The writes are further down.

export const CLAIM_PAGE_SIZE = 25;

/** Times compared at millisecond precision: a JS Date, and so the browser, has no microseconds */
const toMs = (column: SQL | AnyPgColumn) => sql`date_trunc('milliseconds', ${column})`;

const notMine = (actor: Actor) =>
  actor.customerId === null ? undefined : ne(claims.customerId, actor.customerId);

const sentOnly = ne(claims.status, "draft");
const isOpen = inArray(claims.status, [...STAFF_OPEN_STATUSES]);

const ownerSchema = z.string().regex(/^(unassigned|mine|all|H-[0-9]{3})$/);
const cursorSchema = z.object({ at: z.iso.datetime(), id: z.uuid() });

const person = (row: { name: string | null; code: string | null }): StaffPerson | null =>
  row.name && row.code ? { name: row.name, code: row.code } : null;

const policyLineOf = (
  labels: Awaited<ReturnType<typeof labelsFor>>,
  quoteItemId: string,
  product: string,
) => {
  const { title, subtitle } = policyTitle(labels.get(quoteItemId) ?? null, product as ClaimProduct);
  return subtitle && subtitle !== title ? `${title} · ${subtitle}` : title;
};

async function ownerFilter(actor: Actor, owner: string, db: Db): Promise<SQL | undefined | null> {
  if (owner === "unassigned") return isNull(claims.assignedHandlerId);
  if (owner === "mine") return eq(claims.assignedHandlerId, actor.userId);
  if (owner === "all") return undefined;
  requirePermission(actor, "claims.assign");
  const [member] = await db
    .select({ userId: staffMembers.userId })
    .from(staffMembers)
    .where(eq(staffMembers.staffCode, owner));
  // An unknown code lists nothing
  return member ? eq(claims.assignedHandlerId, member.userId) : null;
}

export const staffListClaims = defineRead(
  "claims.read_all",
  z.object({
    owner: ownerSchema.default("unassigned"),
    status: z.enum(CLAIM_STATUS_FILTERS).default("open"),
    after: cursorSchema.optional(),
  }),
  async (actor, { owner, status, after }, db): Promise<StaffClaimPage> => {
    const byOwner = await ownerFilter(actor, owner, db);
    if (byOwner === null) return { rows: [], next: null };
    // Open work oldest first; finished claims newest first (decision 4)
    const ascending = status === "open" || STAFF_OPEN_STATUSES.some((s) => s === status);
    const sentAt = toMs(claims.submittedAt);
    const page = after
      ? ascending
        ? sql`(${sentAt}, ${claims.id}) > (${after.at}::timestamptz, ${after.id}::uuid)`
        : sql`(${sentAt}, ${claims.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`
      : undefined;

    const lastStaffTouch = sql`greatest(
      (select max(e.created_at) from claim_events e
         join staff_members s on s.user_id = e.actor_user_id
        where e.claim_id = ${claims.id}),
      (select max(m.created_at) from claim_messages m
        where m.claim_id = ${claims.id} and m.sender_kind = 'staff'))`;

    const rows = await db
      .select({
        id: claims.id,
        reference: claims.reference,
        status: claims.status,
        incidentType: claims.incidentType,
        submittedAt: claims.submittedAt,
        sentAtMs: sql<string>`to_char(${sentAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
        firstName: customers.firstName,
        lastName: customers.lastName,
        product: policies.product,
        quoteItemId: policies.quoteItemId,
        handlerName: staffMembers.displayName,
        handlerCode: staffMembers.staffCode,
        newMessage: sql<boolean>`exists (select 1 from claim_messages m
          where m.claim_id = ${claims.id} and m.sender_kind = 'customer' and m.read_at is null)`,
        newFiles: sql<boolean>`exists (select 1 from claim_events f
          where f.claim_id = ${claims.id} and f.type = 'file_added'
            and f.created_at > coalesce(${lastStaffTouch}, '-infinity'::timestamptz))`,
      })
      .from(claims)
      .innerJoin(customers, eq(customers.id, claims.customerId))
      .innerJoin(policies, eq(policies.id, claims.policyId))
      .leftJoin(staffMembers, eq(staffMembers.userId, claims.assignedHandlerId))
      .where(
        and(
          sentOnly,
          notMine(actor),
          byOwner,
          status === "open" ? isOpen : eq(claims.status, status),
          page,
        ),
      )
      .orderBy(...(ascending ? [asc(sentAt), asc(claims.id)] : [desc(sentAt), desc(claims.id)]))
      .limit(CLAIM_PAGE_SIZE + 1);

    const shown = rows.slice(0, CLAIM_PAGE_SIZE);
    const labels = await labelsFor(
      db,
      shown.map((r) => r.quoteItemId),
    );
    const last = shown.at(-1);
    return {
      rows: shown.map((r) => ({
        id: r.id,
        reference: r.reference,
        product: r.product as ClaimProduct,
        incidentType: r.incidentType as IncidentType,
        policyLine: policyLineOf(labels, r.quoteItemId, r.product),
        customerName: `${r.firstName} ${r.lastName}`,
        status: r.status as SubmittedStatus,
        handler: person({ name: r.handlerName, code: r.handlerCode }),
        submittedAt: r.submittedAt!,
        newMessage: r.newMessage,
        newFiles: r.newFiles,
      })),
      next: rows.length > CLAIM_PAGE_SIZE && last ? { at: last.sentAtMs, id: last.id } : null,
    };
  },
);

export const staffClaimCounts = defineRead(
  "claims.read_all",
  z.object({}),
  async (actor, _input, db): Promise<StaffClaimCounts> => countsFor(db, actor),
);

export const staffGetClaim = defineRead(
  "claims.read_all",
  z.object({ reference: z.string().regex(/^KRB-C-[0-9]{5}$/) }),
  async (actor, { reference }, db): Promise<StaffClaimView> =>
    // One transaction, so the view is recorded only if the read succeeds and a refused read writes
    // nothing (4.5b)
    withTx(db, async (tx) => {
      const claim = await tx.query.claims.findFirst({
        where: and(eq(claims.reference, reference), sentOnly),
      });
      if (!claim) throw new AuthzError("NOT_FOUND");
      assertNoConflict(actor, claim.customerId);
      const view = await claimView(tx, actor, claim);
      // Opening the claim is reading the customer's messages (decision 9)
      await tx
        .update(claimMessages)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(claimMessages.claimId, claim.id),
            eq(claimMessages.senderKind, "customer"),
            isNull(claimMessages.readAt),
          ),
        );
      await audit(tx, { actor, action: "claim.viewed", entityId: claim.id });
      return view;
    }),
);

type ClaimRow = typeof claims.$inferSelect;

async function claimView(tx: Tx, actor: Actor, claim: ClaimRow): Promise<StaffClaimView> {
  const [owner] = await tx
    .select({
      userId: customers.userId,
      firstName: customers.firstName,
      lastName: customers.lastName,
      phone: customers.phone,
      email: users.email,
    })
    .from(customers)
    .innerJoin(users, eq(users.id, customers.userId))
    .where(eq(customers.id, claim.customerId));
  const policy = (await tx.query.policies.findFirst({ where: eq(policies.id, claim.policyId) }))!;
  const actorStaff = sql`(select display_name from staff_members s where s.user_id = ${claimEvents.actorUserId})`;

  const [parties, events, messages, settlement, handler, claimFiles, labels] = await Promise.all([
    tx
      .select({
        name: claimThirdParties.name,
        registration: claimThirdParties.registration,
        insurerName: claimThirdParties.insurerName,
        policyNumber: claimThirdParties.policyNumber,
        phone: claimThirdParties.phone,
      })
      .from(claimThirdParties)
      .where(eq(claimThirdParties.claimId, claim.id))
      .orderBy(asc(claimThirdParties.createdAt), asc(claimThirdParties.id)),
    tx
      .select({
        id: claimEvents.id,
        type: claimEvents.type,
        visibility: claimEvents.visibility,
        fromStatus: claimEvents.fromStatus,
        toStatus: claimEvents.toStatus,
        note: claimEvents.note,
        reason: claimEvents.reason,
        actorUserId: claimEvents.actorUserId,
        createdAt: claimEvents.createdAt,
        name: sql<string | null>`${actorStaff}`,
        code: sql<
          string | null
        >`(select staff_code from staff_members s where s.user_id = ${claimEvents.actorUserId})`,
      })
      .from(claimEvents)
      .where(eq(claimEvents.claimId, claim.id)),
    tx
      .select({
        id: claimMessages.id,
        senderKind: claimMessages.senderKind,
        body: claimMessages.body,
        createdAt: claimMessages.createdAt,
        name: staffMembers.displayName,
        code: staffMembers.staffCode,
      })
      .from(claimMessages)
      .leftJoin(staffMembers, eq(staffMembers.userId, claimMessages.senderUserId))
      .where(eq(claimMessages.claimId, claim.id)),
    tx
      .select({
        row: claimSettlements,
        name: staffMembers.displayName,
        code: staffMembers.staffCode,
      })
      .from(claimSettlements)
      .leftJoin(staffMembers, eq(staffMembers.userId, claimSettlements.approvedBy))
      .where(eq(claimSettlements.claimId, claim.id))
      .then((r) => r[0] ?? null),
    claim.assignedHandlerId
      ? tx.query.staffMembers.findFirst({ where: eq(staffMembers.userId, claim.assignedHandlerId) })
      : null,
    tx
      .select({
        id: files.id,
        kind: files.kind,
        mime: files.mime,
        thumbKey: files.thumbKey,
        confirmedAt: files.confirmedAt,
      })
      .from(files)
      .where(and(eq(files.claimId, claim.id), eq(files.status, "ready")))
      .orderBy(asc(files.createdAt), asc(files.id)),
    labelsFor(tx, [policy.quoteItemId]),
  ]);

  const store = getObjectStore();
  const submittedAt = claim.submittedAt ?? claim.createdAt;
  // Thumbnails come with the claim: opening it is audited as claim.viewed; a full-size file is
  // its own file.viewed (decision 8)
  const fileViews: StaffClaimFile[] = await Promise.all(
    claimFiles.map(async (f) => ({
      id: f.id,
      kind: f.kind as StaffClaimFile["kind"],
      mime: f.mime,
      thumbUrl: f.thumbKey ? await store.presignGet(f.thumbKey) : null,
      addedOn: f.confirmedAt && f.confirmedAt > submittedAt ? todayIso(f.confirmedAt) : null,
    })),
  );

  const timeline: TimelineItem[] = [
    ...events.map((e): TimelineItem => ({
      kind: "event",
      id: `e${e.id}`,
      type: e.type,
      visibility: e.visibility as "customer" | "internal",
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      note: e.note,
      reason: e.reason as ClaimDeclineReason | null,
      by:
        person(e) ??
        (e.actorUserId !== null && e.actorUserId === owner?.userId ? "customer" : "system"),
      at: e.createdAt,
    })),
    ...messages.map((m): TimelineItem => ({
      kind: "message",
      id: `m${m.id}`,
      from: m.senderKind === "staff" ? "staff" : "customer",
      by: m.senderKind === "staff" ? person(m) : null,
      body: m.body,
      at: m.createdAt,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id));

  const s = settlement?.row;
  const status = claim.status as SubmittedStatus;
  return {
    id: claim.id,
    reference: claim.reference,
    version: claim.version,
    status,
    product: policy.product as ClaimProduct,
    submittedAt,
    handler: handler
      ? { name: handler.displayName, code: handler.staffCode, userId: handler.userId }
      : null,
    isMine: claim.assignedHandlerId === actor.userId,
    handlerDeactivated: handler?.deactivatedAt != null,
    customer: {
      name: `${owner!.firstName} ${owner!.lastName}`,
      firstName: owner!.firstName,
      email: owner!.email,
      mobile: owner!.phone,
    },
    policy: {
      reference: policy.reference,
      coverLevel: policy.coverLevel,
      policyLine: policyLineOf(labels, policy.quoteItemId, policy.product),
      startsOn: policy.startsOn,
      endsOn: policy.endsOn,
      compulsoryExcessPence: policy.compulsoryExcessPence,
      voluntaryExcessPence: policy.voluntaryExcessPence ?? 0,
    },
    details: {
      incidentType: claim.incidentType as IncidentType,
      incidentAt: claim.incidentAt,
      location: claim.incidentLocation,
      description: claim.description,
      chips: Object.fromEntries(ALL_CHIPS.map((chip) => [chip, claim[chip]])) as Record<
        ChipKey,
        boolean
      >,
      policeAttended: claim.policeAttended,
      policeReference: claim.policeReference,
      thirdParties: parties,
    },
    files: fileViews,
    settlement: s
      ? {
          approvedPence: s.approvedAmountPence,
          excessPence: s.excessPence,
          payoutPence: s.payoutPence,
          payeeName: s.payeeName,
          accountLast4: s.accountLast4,
          status: s.status as "scheduled" | "paid",
          expectedOn: s.expectedOn,
          paidAt: s.paidAt,
          recordedBy: person(settlement),
          recordedAt: s.createdAt,
        }
      : null,
    timeline,
    moves: movesFrom(status, { hasSettlement: s?.status === "scheduled" }),
  };
}

export const staffAssignableHandlers = defineRead(
  "claims.assign",
  z.object({}),
  async (_actor, _input, db): Promise<AssignableHandler[]> => {
    const open = db
      .select({ handler: claims.assignedHandlerId, n: count().as("n") })
      .from(claims)
      .where(isOpen)
      .groupBy(claims.assignedHandlerId)
      .as("open");
    const rows = await db
      .selectDistinct({
        userId: staffMembers.userId,
        name: staffMembers.displayName,
        code: staffMembers.staffCode,
        openClaims: sql<number>`coalesce(${open.n}, 0)::int`,
      })
      .from(staffMembers)
      .innerJoin(staffRoles, eq(staffRoles.userId, staffMembers.userId))
      .leftJoin(open, eq(open.handler, staffMembers.userId))
      .where(
        and(
          isNull(staffMembers.deactivatedAt),
          inArray(staffRoles.role, ["claims_handler", "admin"]),
        ),
      );
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  },
);

// ---- Writes (decisions 11–22). Each is one transaction: lock, check, change, events, bell,
// email job, audit. A refusal writes nothing. ----

const versioned = { claimId: z.uuid(), version: z.number().int().min(1) };

const isOpenStatus = (status: string) => STAFF_OPEN_STATUSES.some((s) => s === status);

export interface ClaimWriteResult {
  claimId: string;
  status: SubmittedStatus;
  version: number;
  [key: string]: string | number;
}

/** "Assign to me": an unassigned open claim; a received one starts being assessed (decision 11) */
export const staffAssignClaim = defineWrite(
  z.object(versioned),
  { idempotent: { action: "claim.assign" } },
  async (actor, input, tx): Promise<ClaimWriteResult | ReturnType<typeof rejected>> => {
    requirePermission(actor, "claims.update");
    const claim = await lockClaim(tx, actor, input.claimId);
    if (
      claim.version !== input.version ||
      claim.assignedHandlerId !== null ||
      !isOpenStatus(claim.status)
    ) {
      return rejected(CLAIM_CHANGED);
    }
    const me = await staffPersonOf(tx, actor.userId);
    if (claim.status === "received") {
      await statusChanged(tx, claim, "assessing", {
        actor,
        set: { assignedHandlerId: actor.userId },
      });
    } else {
      await bump(tx, claim, { assignedHandlerId: actor.userId });
    }
    await internalNote(tx, claim.id, `${shown(me)} picked this up.`, actor.userId);
    await audit(tx, {
      actor,
      action: "claim.assigned",
      entityId: claim.id,
      changes: { from: null, to: me.code },
    });
    return { claimId: claim.id, status: claim.status, version: claim.version };
  },
);

const NOT_A_HANDLER = "Choose someone who can handle claims.";

/** An admin hands an open claim to a named handler, or back to the queue (decision 11) */
export const staffReassignClaim = defineWrite(
  z.object({ ...versioned, toUserId: z.string().min(1).nullable() }),
  { idempotent: { action: "claim.reassign" } },
  async (actor, input, tx): Promise<ClaimWriteResult | ReturnType<typeof rejected>> => {
    requirePermission(actor, "claims.assign");
    const claim = await lockClaim(tx, actor, input.claimId);
    if (claim.version !== input.version || !isOpenStatus(claim.status)) {
      return rejected(CLAIM_CHANGED);
    }
    let target: StaffPerson | null = null;
    if (input.toUserId !== null) {
      const [row] = await tx
        .selectDistinct({ name: staffMembers.displayName, code: staffMembers.staffCode })
        .from(staffMembers)
        .innerJoin(staffRoles, eq(staffRoles.userId, staffMembers.userId))
        .where(
          and(
            eq(staffMembers.userId, input.toUserId),
            isNull(staffMembers.deactivatedAt),
            inArray(staffRoles.role, ["claims_handler", "admin"]),
          ),
        );
      if (!row) return rejected(NOT_A_HANDLER, { toUserId: NOT_A_HANDLER });
      target = row;
    }
    const from = claim.assignedHandlerId
      ? (await staffPersonOf(tx, claim.assignedHandlerId)).code
      : null;
    const me = await staffPersonOf(tx, actor.userId);
    if (claim.status === "received" && target) {
      await statusChanged(tx, claim, "assessing", {
        actor,
        set: { assignedHandlerId: input.toUserId },
      });
    } else {
      await bump(tx, claim, { assignedHandlerId: input.toUserId });
    }
    await internalNote(
      tx,
      claim.id,
      target
        ? `Assigned to ${shown(target)} by ${shown(me)}`
        : `Returned to the queue by ${shown(me)}`,
      actor.userId,
    );
    await audit(tx, {
      actor,
      action: "claim.assigned",
      entityId: claim.id,
      changes: { from, to: target?.code ?? null },
    });
    return { claimId: claim.id, status: claim.status, version: claim.version };
  },
);

/**
 * Whether the actor may act on the claim now (decision 10): its holder, or an admin. An unassigned
 * claim must be assigned first; someone else's is refused as changed, since the page showed it as
 * actionable only while it wasn't held by another.
 */
function mayAct(actor: Actor, claim: { assignedHandlerId: string | null }): string | null {
  if (actor.staff?.permissions.has("claims.assign")) return null;
  if (claim.assignedHandlerId === null) return ASSIGN_FIRST;
  return claim.assignedHandlerId === actor.userId ? null : CLAIM_CHANGED;
}

const longText = z.string().trim().min(10, "Write at least 10 characters.").max(1000);

const moveSchema = z.discriminatedUnion("move", [
  z.object({ ...versioned, move: z.literal("approve") }),
  z.object({
    ...versioned,
    move: z.literal("decline"),
    reason: z.enum(CLAIM_DECLINE_REASONS, "Choose a reason."),
    explanation: longText,
  }),
  z.object({ ...versioned, move: z.literal("reopen"), note: longText }),
]);

/** Approve, decline with a reason, or reopen (decisions 12–13) */
export const staffMoveClaim = defineWrite(
  moveSchema,
  { idempotent: { action: "claim.move" } },
  async (actor, input, tx): Promise<ClaimWriteResult | ReturnType<typeof rejected>> => {
    requirePermission(actor, "claims.update");
    const claim = await lockClaim(tx, actor, input.claimId);
    const { from, to } = MOVES[input.move];
    if (claim.version !== input.version || claim.status !== from || !canMove(from, to)) {
      return rejected(CLAIM_CHANGED);
    }
    // A decline keeps its handler. If they've gone, only an admin reopens it, and it goes back to
    // the queue (decision 12)
    const holderGone =
      input.move === "reopen" && claim.assignedHandlerId !== null
        ? ((
            await tx
              .select({ gone: staffMembers.deactivatedAt })
              .from(staffMembers)
              .where(eq(staffMembers.userId, claim.assignedHandlerId))
          )[0]?.gone ?? null) !== null
        : false;
    const refusal = holderGone
      ? actor.staff?.permissions.has("claims.assign")
        ? null
        : CLAIM_CHANGED
      : mayAct(actor, claim);
    if (refusal) return rejected(refusal);

    if (input.move === "approve") {
      await statusChanged(tx, claim, "approved", { actor });
    } else if (input.move === "decline") {
      await statusChanged(tx, claim, "declined", {
        actor,
        note: input.explanation,
        reason: input.reason,
      });
      // The reason also reaches the thread as a message from the handler, with no second bell
      await tx.insert(claimMessages).values({
        claimId: claim.id,
        senderKind: "staff",
        senderUserId: actor.userId,
        body: input.explanation,
      });
    } else {
      await statusChanged(tx, claim, "assessing", {
        actor,
        set: holderGone ? { assignedHandlerId: null } : undefined,
      });
      await internalNote(tx, claim.id, input.note, actor.userId);
    }
    return { claimId: claim.id, status: claim.status, version: claim.version };
  },
);
