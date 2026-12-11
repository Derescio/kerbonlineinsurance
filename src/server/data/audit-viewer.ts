import { and, asc, desc, eq, gt, inArray, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import {
  actionsInArea,
  cleanFilters,
  describeAction,
  roleLabelOf,
} from "#/features/staff/audit/catalog";
import type {
  AuditActorKind,
  AuditFilters,
  AuditLastCheck,
  AuditPage,
  AuditPerson,
  AuditRow,
  VerifyOutcome,
} from "#/features/staff/types";
import { ANCHOR_PREFIX, verifyAgainstAnchors } from "#/server/audit/anchor";
import { audit } from "#/server/audit/audit";
import type { AuditValue } from "#/server/audit/chain";
import { verifyAuditChain } from "#/server/audit/verify";
import { requirePermission, type Actor } from "#/server/auth/actor";
import { getDb, type Db } from "#/server/db/client";
import { withTx } from "#/server/db/tx";
import { getAuditEnv } from "#/server/env";
import { getObjectStore, type ObjectStore } from "#/server/uploads/store";
import { limit } from "#/server/db/rate-limit";
import { accountClosures, auditLog, staffMembers, users } from "#/server/db/schema";

import { defineRead } from "./define";
import { AUDIT_LOOKUP_RULE } from "./rate-limit-rules";

// Admins reading the audit log (6.8c). Every read needs audit.read (admin only). Rows leave here
// without hashes or the IP hash, and customers only ever as "Customer" and an id (decision 6).

export const AUDIT_PAGE_SIZE = 50;

interface ActorFacts {
  userId: string | null;
  displayName: string | null;
  staffCode: string | null;
  userExists: boolean;
  closed: boolean;
}

/** The order matters: system, staff, deleted, closed, customer (decision 5) */
function actorOf(f: ActorFacts): { kind: AuditActorKind; label: string } {
  if (f.userId === null) return { kind: "system", label: "System" };
  if (f.displayName !== null) return { kind: "staff", label: `${f.displayName} (${f.staffCode})` };
  if (!f.userExists) return { kind: "deleted", label: "Deleted account" };
  if (f.closed) return { kind: "closed", label: "Closed account" };
  return { kind: "customer", label: "Customer" };
}

/** Whether the user has a finished closure */
function closedFlag(userId: SQL | typeof auditLog.actorUserId) {
  return sql<boolean>`exists (select 1 from ${accountClosures} where ${accountClosures.userId} = ${userId} and ${accountClosures.closedAt} is not null)`;
}

function filterSql(f: AuditFilters): SQL[] {
  const where: SQL[] = [];
  if (f.person) {
    // Two branches, each on its own index, rather than an OR the planner estimates badly
    where.push(
      sql`${auditLog.id} in (select id from ${auditLog} where ${auditLog.actorUserId} = ${f.person} union all select id from ${auditLog} where ${auditLog.entityType} = 'user' and ${auditLog.entityId} = ${f.person})`,
    );
  }
  if (f.action) {
    where.push(
      f.action.includes(".")
        ? eq(auditLog.action, f.action)
        : // An area is its known actions: the action index serves it, and no LIKE wildcards
          inArray(auditLog.action, actionsInArea(f.action)),
    );
  }
  if (f.type) {
    where.push(eq(auditLog.entityType, f.type));
    if (f.id) where.push(eq(auditLog.entityId, f.id));
  }
  if (f.from) {
    where.push(
      sql`${auditLog.createdAt} >= (${f.from}::date)::timestamp at time zone 'Europe/London'`,
    );
  }
  if (f.to) {
    where.push(
      sql`${auditLog.createdAt} < (${f.to}::date + 1)::timestamp at time zone 'Europe/London'`,
    );
  }
  return where;
}

async function anyRow(db: Db, where: SQL[]): Promise<boolean> {
  const [row] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(...where))
    .limit(1);
  return row !== undefined;
}

const filtersInput = z.object({
  person: z.string().max(200).optional(),
  action: z.string().max(100).optional(),
  type: z.string().max(100).optional(),
  id: z.string().max(200).optional(),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
});

const cursor = z.number().int().positive().optional();

/** A page of the log, newest first, keyset on id (decision 4) */
export const auditList = defineRead(
  "audit.read",
  z.object({ filters: filtersInput, before: cursor, after: cursor }),
  async (_actor, { filters, before, after }, db): Promise<AuditPage> => {
    const where = filterSql(cleanFilters(filters));
    const forward = after !== undefined && before === undefined;
    const bound =
      before !== undefined
        ? lt(auditLog.id, before)
        : forward
          ? gt(auditLog.id, after!)
          : undefined;

    const fetched = await db
      .select({
        id: auditLog.id,
        createdAt: auditLog.createdAt,
        actorUserId: auditLog.actorUserId,
        actorRole: auditLog.actorRole,
        action: auditLog.action,
        entityType: auditLog.entityType,
        entityId: auditLog.entityId,
        changes: auditLog.changes,
        reason: auditLog.reason,
        requestId: auditLog.requestId,
        displayName: staffMembers.displayName,
        staffCode: staffMembers.staffCode,
        userExists: sql<boolean>`${users.id} is not null`,
        closed: closedFlag(auditLog.actorUserId),
      })
      .from(auditLog)
      .leftJoin(staffMembers, eq(staffMembers.userId, auditLog.actorUserId))
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(and(...where, bound))
      .orderBy(forward ? asc(auditLog.id) : desc(auditLog.id))
      .limit(AUDIT_PAGE_SIZE + 1);

    const more = fetched.length > AUDIT_PAGE_SIZE;
    const page = fetched.slice(0, AUDIT_PAGE_SIZE);
    if (forward) page.reverse();

    const rows: AuditRow[] = page.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      actor: { ...actorOf({ ...r, userId: r.actorUserId }), userId: r.actorUserId },
      roleLabel: roleLabelOf(r.actorRole),
      action: r.action,
      description: describeAction(r.action),
      entityType: r.entityType,
      entityId: r.entityId,
      changes: (r.changes as Record<string, AuditValue> | null) ?? null,
      reason: r.reason,
      requestId: r.requestId,
    }));

    const first = rows[0];
    const last = rows.at(-1);
    if (!first || !last) return { rows, newer: null, older: null };
    // The side we paged towards knows from the extra row; the side we came from is checked
    const newer = forward
      ? more
        ? first.id
        : null
      : before !== undefined && (await anyRow(db, [...where, gt(auditLog.id, first.id)]))
        ? first.id
        : null;
    const older = forward
      ? (await anyRow(db, [...where, lt(auditLog.id, last.id)]))
        ? last.id
        : null
      : more
        ? last.id
        : null;
    return { rows, newer, older };
  },
);

/** Every staff member for the person picker, deactivated ones marked (decision 3) */
export const auditStaffPeople = defineRead(
  "audit.read",
  z.object({}),
  async (_actor, _input, db): Promise<AuditPerson[]> => {
    const rows = await db
      .select({
        userId: staffMembers.userId,
        displayName: staffMembers.displayName,
        staffCode: staffMembers.staffCode,
        deactivatedAt: staffMembers.deactivatedAt,
      })
      .from(staffMembers)
      .orderBy(asc(staffMembers.displayName), asc(staffMembers.staffCode));
    return rows.map((r) => ({
      userId: r.userId,
      kind: "staff",
      label: `${r.displayName} (${r.staffCode})`,
      deactivated: r.deactivatedAt !== null,
    }));
  },
);

/** A customer by their exact email; only the id comes back (decision 3) */
export const auditFindPerson = defineRead(
  "audit.read",
  z.object({ email: z.string().max(320) }),
  async (actor, { email }, db): Promise<{ userId: string } | { error: "not_found" }> => {
    await limit(`audit.find_person:user:${actor.userId}`, AUDIT_LOOKUP_RULE);
    const normalised = email.trim().toLowerCase();
    if (!normalised) return { error: "not_found" };
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      // Emails are stored lowercased (as 6.8b's Add staff relies on), so the unique index serves it
      .where(eq(users.email, normalised))
      .limit(1);
    return row ? { userId: row.id } : { error: "not_found" };
  },
);

/** The chip's label for whoever the URL names */
export const auditPersonLabel = defineRead(
  "audit.read",
  z.object({ userId: z.string().min(1).max(200) }),
  async (_actor, { userId }, db): Promise<AuditPerson> => {
    const [row] = await db
      .select({
        displayName: staffMembers.displayName,
        staffCode: staffMembers.staffCode,
        deactivatedAt: staffMembers.deactivatedAt,
        closed: closedFlag(sql`${users.id}`),
      })
      .from(users)
      .leftJoin(staffMembers, eq(staffMembers.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1);
    const facts: ActorFacts = {
      userId,
      displayName: row?.displayName ?? null,
      staffCode: row?.staffCode ?? null,
      userExists: row !== undefined,
      closed: row?.closed ?? false,
    };
    return { userId, ...actorOf(facts), deactivated: (row?.deactivatedAt ?? null) !== null };
  },
);

/** The newest Verify chain result, for the line above the button (decision 8) */
export const auditLastCheck = defineRead(
  "audit.read",
  z.object({}),
  async (_actor, _input, db): Promise<AuditLastCheck | null> => {
    const [row] = await db
      .select({
        at: auditLog.createdAt,
        actorUserId: auditLog.actorUserId,
        ok: sql<boolean>`coalesce((${auditLog.changes} ->> 'ok')::boolean, false)`,
        displayName: staffMembers.displayName,
        staffCode: staffMembers.staffCode,
        userExists: sql<boolean>`${users.id} is not null`,
        closed: closedFlag(auditLog.actorUserId),
      })
      .from(auditLog)
      .leftJoin(staffMembers, eq(staffMembers.userId, auditLog.actorUserId))
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(eq(auditLog.action, "audit.verified"))
      .orderBy(desc(auditLog.id))
      .limit(1);
    if (!row) return null;
    const byLabel = actorOf({ ...row, userId: row.actorUserId }).label;
    return { at: row.at, byLabel, ok: row.ok };
  },
);

/** `2026-12-03` from `audit-anchors/2026-12-03.json` */
function anchorDayOf(key: string): string | null {
  const day = key.slice(ANCHOR_PREFIX.length).replace(/\.json$/, "");
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/**
 * Verify chain (decision 8). Not a defineWrite: that runs everything in one transaction with a 10 s
 * statement timeout, and the walk must run outside it. The walk reads in batches on the pool;
 * only the audit.verified row is written in a transaction. No idempotency key: a second click is
 * another check, audited as one.
 */
async function verify(
  actor: Actor | null,
  deps: { store?: Pick<ObjectStore, "list" | "getText"> } = {},
): Promise<VerifyOutcome> {
  const known = requirePermission(actor, "audit.read");
  const db = getDb();

  let outcome: VerifyOutcome;
  let entityId = "0";
  const chain = await verifyAuditChain(db.$client, getAuditEnv());
  if (!chain.ok) {
    entityId = String(chain.rowId);
    outcome = {
      ok: false,
      kind: "chain",
      rowId: chain.rowId,
      reason: chain.reason,
      checkedAt: new Date(),
    };
  } else {
    if (chain.lastId !== null) entityId = String(chain.lastId);
    const anchors = await verifyAgainstAnchors(db.$client, deps.store ?? getObjectStore());
    outcome = anchors.ok
      ? {
          ok: true,
          rows: chain.rows,
          anchors: anchors.anchors,
          otherChains: anchors.otherChains,
          checkedAt: new Date(),
        }
      : {
          ok: false,
          kind: "anchor",
          anchorDay: anchorDayOf(anchors.anchor),
          reason: anchors.reason,
          checkedAt: new Date(),
        };
    if (!anchors.ok) entityId = "0";
  }

  const changes: Record<string, AuditValue> = outcome.ok
    ? { ok: true, rows: outcome.rows, anchors: outcome.anchors }
    : {
        ok: false,
        failedRowId: outcome.kind === "chain" ? outcome.rowId : null,
        reason: outcome.reason,
      };
  await withTx(db, (tx) =>
    audit(tx, { actor: known, action: "audit.verified", entityId, changes }),
  );
  return outcome;
}

/** Marked as a write, as defineWrite marks its own, so the permission suite's read census skips it */
export const auditVerify = Object.assign(verify, { kind: "write" as const });
