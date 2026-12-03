import { createHmac } from "node:crypto";

import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import {
  NOT_FRESH,
  STAFF_CHANGED,
  type StaffListing,
  type StaffMember,
} from "#/features/staff/types";
import type { ValidationFailure } from "#/lib/validation";
import { OPEN_CLAIM_STATUSES } from "#/server/account/constants";
import { audit } from "#/server/audit/audit";
import { requireFresh, requirePermission, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { claimEvents, claims, sessions, staffMembers, staffRoles, users } from "#/server/db/schema";
import { staffRoles as roleValues, type StaffRole } from "#/server/db/schema/values";
import { withSavepoint, type Tx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";

import { getAccountState } from "./account";
import { defineRead, defineWrite, rejected } from "./define";

// Admins managing who is staff (6.8b). Every read and write needs staff.manage (admin only).

const statusInput = z.object({ status: z.enum(["active", "deactivated"]) });

/** The staff page: one tab's members, sorted by name, and both tabs' counts (decision 2) */
export const staffListMembers = defineRead(
  "staff.manage",
  statusInput,
  async (actor, { status }, db): Promise<StaffListing> => {
    const rows = await db
      .select({
        userId: staffMembers.userId,
        displayName: staffMembers.displayName,
        staffCode: staffMembers.staffCode,
        email: users.email,
        roles: sql<
          StaffRole[]
        >`coalesce(array_agg(${staffRoles.role} order by ${staffRoles.role}) filter (where ${staffRoles.role} is not null), '{}')`,
        startedAt: staffMembers.startedAt,
        deactivatedAt: staffMembers.deactivatedAt,
      })
      .from(staffMembers)
      .innerJoin(users, eq(users.id, staffMembers.userId))
      .leftJoin(staffRoles, eq(staffRoles.userId, staffMembers.userId))
      .where(
        status === "active"
          ? isNull(staffMembers.deactivatedAt)
          : isNotNull(staffMembers.deactivatedAt),
      )
      .groupBy(staffMembers.userId, users.email)
      .orderBy(asc(staffMembers.displayName), asc(staffMembers.staffCode));

    const totals = await db
      .select({ deactivated: sql<boolean>`${staffMembers.deactivatedAt} is not null`, n: count() })
      .from(staffMembers)
      .groupBy(sql`${staffMembers.deactivatedAt} is not null`);
    const counts = { active: 0, deactivated: 0 };
    for (const t of totals) counts[t.deactivated ? "deactivated" : "active"] = t.n;

    const members: StaffMember[] = rows.map((r) => ({ ...r, isYou: r.userId === actor.userId }));
    return { members, counts };
  },
);

/** How many open claims the deactivate dialog says go back to the queue (decision 5) */
export const staffOpenClaimCount = defineRead(
  "staff.manage",
  z.object({ userId: z.string().min(1) }),
  async (_actor, { userId }, db): Promise<{ count: number }> => {
    const [row] = await db
      .select({ n: count() })
      .from(claims)
      .where(
        and(eq(claims.assignedHandlerId, userId), inArray(claims.status, [...OPEN_CLAIM_STATUSES])),
      );
    return { count: row?.n ?? 0 };
  },
);

// ---- Writes (decisions 3–8) ----

/** pg_advisory_xact_lock key every staff write takes first: 0x6b657273, "kers" */
export const STAFF_LOCK_KEY = 1801810547;

export const OWN_ADMIN = "You can't remove your own admin access.";
export const LAST_ADMIN = "Kerb needs at least one active admin.";

const NO_ACCOUNT = "No account uses that email. They need to sign up first.";
const UNVERIFIED = "That account hasn't confirmed its email yet.";
const CLOSING = "That account is being closed.";
const ALREADY_STAFF = "They're already staff.";
const DEACTIVATED_STAFF = "They're deactivated staff. Reactivate them instead.";
const NO_CODES = "No staff codes left.";

const roleList = (message: string) =>
  z
    .array(z.enum(roleValues))
    .min(1, message)
    .transform((roles) => [...new Set(roles)].sort() as StaffRole[]);

/** Staff changes need staff.manage and a code given in the last 2 hours (decision 8) */
async function freshAdmin(actor: Actor): Promise<ValidationFailure | null> {
  requirePermission(actor, "staff.manage");
  try {
    requireFresh(actor);
  } catch {
    return { code: "VALIDATION", message: NOT_FRESH, fields: {} };
  }
  return null;
}

/**
 * Takes the staff lock, then checks the acting admin again: the actor was read when the request
 * began, and another admin may have deactivated or demoted them while this one waited.
 */
async function lock(tx: Tx, actor: Actor) {
  await tx.execute(sql`select pg_advisory_xact_lock(${STAFF_LOCK_KEY}::bigint)`);
  const [still] = await tx
    .select({ userId: staffRoles.userId })
    .from(staffRoles)
    .innerJoin(staffMembers, eq(staffMembers.userId, staffRoles.userId))
    .innerJoin(users, eq(users.id, staffRoles.userId))
    .where(
      and(
        eq(staffRoles.userId, actor.userId),
        eq(staffRoles.role, "admin"),
        isNull(staffMembers.deactivatedAt),
        eq(users.twoFactorEnabled, true),
      ),
    );
  if (!still) throw new AuthzError("FORBIDDEN");
}

/** Admins who can open the console: active, with 2FA on (decision 7) */
async function usableAdmins(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(staffRoles)
    .innerJoin(staffMembers, eq(staffMembers.userId, staffRoles.userId))
    .innerJoin(users, eq(users.id, staffRoles.userId))
    .where(
      and(
        eq(staffRoles.role, "admin"),
        isNull(staffMembers.deactivatedAt),
        eq(users.twoFactorEnabled, true),
      ),
    );
  return row?.n ?? 0;
}

async function rolesOf(tx: Tx, userId: string): Promise<StaffRole[]> {
  const rows = await tx
    .select({ role: staffRoles.role })
    .from(staffRoles)
    .where(eq(staffRoles.userId, userId));
  return rows.map((r) => r.role as StaffRole).sort();
}

/** The target's staff row, locked until the change commits; null when they aren't staff */
async function targetOf(tx: Tx, userId: string) {
  const [row] = await tx
    .select({ displayName: staffMembers.displayName, deactivatedAt: staffMembers.deactivatedAt })
    .from(staffMembers)
    .where(eq(staffMembers.userId, userId))
    .for("update");
  return row ?? null;
}

const sameRoles = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((role, i) => role === b[i]);

function isCodeClash(error: unknown): boolean {
  const e = error as { code?: string; constraint?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint === "staff_members_staff_code_unique") return true;
  return e?.cause !== undefined && isCodeClash(e.cause);
}

async function nextCode(tx: Tx): Promise<string | null> {
  const [row] = await tx
    .select({
      n: sql<number>`coalesce(max(substring(${staffMembers.staffCode} from 3)::int), 0) + 1`,
    })
    .from(staffMembers);
  const n = Number(row!.n);
  return n > 999 ? null : `H-${String(n).padStart(3, "0")}`;
}

const addInput = z.object({
  email: z.string().trim().toLowerCase().min(1, "Enter their email.").max(254),
  displayName: z
    .string()
    .trim()
    .min(1, "Enter a display name.")
    .max(40, "Use 40 characters or fewer."),
  roles: roleList("Choose at least one role."),
});

/** Make an existing, verified account staff (decision 3) */
export const staffAddMember = defineWrite(
  addInput,
  {
    idempotent: {
      action: "staff.add",
      // The request hash is kept for 24 hours: key the email first, so it can't be reversed (6.3)
      hashPayload: ({ email, displayName, roles }: z.output<typeof addInput>) => ({
        email: createHmac("sha256", getAuthEnv().BETTER_AUTH_SECRET)
          .update(`email:${email}`)
          .digest("hex"),
        displayName,
        roles,
      }),
    },
    before: freshAdmin,
  },
  async (actor, { email, displayName, roles }, tx) => {
    await lock(tx, actor);
    const [user] = await tx
      .select({ id: users.id, emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.email, email));
    if (!user) return rejected(NO_ACCOUNT, { email: NO_ACCOUNT });
    if (!user.emailVerified) return rejected(UNVERIFIED, { email: UNVERIFIED });
    if ((await getAccountState(tx, user.id)).kind !== "active") {
      return rejected(CLOSING, { email: CLOSING });
    }
    const existing = await targetOf(tx, user.id);
    if (existing) {
      const message = existing.deactivatedAt ? DEACTIVATED_STAFF : ALREADY_STAFF;
      return rejected(message, { email: message });
    }

    // A clash on the code (another writer outside this lock, such as make-admin) retries once
    let staffCode: string | null = null;
    for (let attempt = 0; attempt < 2 && staffCode === null; attempt++) {
      const code = await nextCode(tx);
      if (code === null) return rejected(NO_CODES);
      try {
        await withSavepoint(tx, async (sp) => {
          await sp.insert(staffMembers).values({ userId: user.id, displayName, staffCode: code });
        });
        staffCode = code;
      } catch (error) {
        if (attempt === 1 || !isCodeClash(error)) throw error;
      }
    }
    await tx.insert(staffRoles).values(roles.map((role) => ({ userId: user.id, role })));
    await audit(tx, { actor, action: "staff.added", entityId: user.id, changes: { roles } });
    // Ids and codes only: idempotency rows keep the response for 24 hours
    return { userId: user.id, staffCode: staffCode!, roles };
  },
);

/** Add or remove an active member's roles, as they were when the admin opened the dialog (decision 4) */
export const staffChangeRoles = defineWrite(
  z.object({
    userId: z.string().min(1),
    seenRoles: roleList("Choose at least one role."),
    roles: roleList("Choose at least one role."),
  }),
  { idempotent: { action: "staff.roles" }, before: freshAdmin },
  async (actor, { userId, seenRoles, roles }, tx) => {
    await lock(tx, actor);
    const target = await targetOf(tx, userId);
    if (!target || target.deactivatedAt) return rejected(STAFF_CHANGED);
    const current = await rolesOf(tx, userId);
    if (!sameRoles(current, seenRoles)) return rejected(STAFF_CHANGED);

    const added = roles.filter((role) => !current.includes(role));
    const removed = current.filter((role) => !roles.includes(role));
    if (userId === actor.userId && removed.includes("admin")) return rejected(OWN_ADMIN);
    if (added.length === 0 && removed.length === 0) return { userId, roles };

    if (removed.length > 0) {
      await tx
        .delete(staffRoles)
        .where(and(eq(staffRoles.userId, userId), inArray(staffRoles.role, removed)));
    }
    if (added.length > 0) {
      await tx.insert(staffRoles).values(added.map((role) => ({ userId, role })));
    }
    // Counted after the change and inside the lock, so two admins demoting each other can't both pass
    if ((await usableAdmins(tx)) === 0) return rejected(LAST_ADMIN);
    await audit(tx, {
      actor,
      action: "staff.roles_changed",
      entityId: userId,
      changes: { added, removed },
    });
    return { userId, roles };
  },
);

const memberInput = z.object({ userId: z.string().min(1) });

/** Sign them out everywhere and return their open claims to the queue (decision 5) */
export const staffDeactivate = defineWrite(
  memberInput,
  { idempotent: { action: "staff.deactivate" }, before: freshAdmin },
  async (actor, { userId }, tx) => {
    await lock(tx, actor);
    const target = await targetOf(tx, userId);
    if (!target || target.deactivatedAt) return rejected(STAFF_CHANGED);
    if (userId === actor.userId) return rejected(OWN_ADMIN);

    await tx
      .update(staffMembers)
      .set({ deactivatedAt: new Date() })
      .where(eq(staffMembers.userId, userId));
    if ((await usableAdmins(tx)) === 0) return rejected(LAST_ADMIN);

    // Not Better Auth's endpoint: the delete must share this transaction (as signOutEverywhere does)
    const revoked = await tx
      .delete(sessions)
      .where(eq(sessions.userId, userId))
      .returning({ id: sessions.id });
    // version + 1, so an edit made on the old view is refused as stale in 6.10
    const returned = await tx
      .update(claims)
      .set({ assignedHandlerId: null, version: sql`${claims.version} + 1` })
      .where(
        and(eq(claims.assignedHandlerId, userId), inArray(claims.status, [...OPEN_CLAIM_STATUSES])),
      )
      .returning({ id: claims.id });
    if (returned.length > 0) {
      await tx.insert(claimEvents).values(
        returned.map(({ id }) => ({
          claimId: id,
          type: "note",
          visibility: "internal",
          note: `Returned to the queue: ${target.displayName} was deactivated`,
          actorUserId: actor.userId,
        })),
      );
    }
    const changes = { revokedSessions: revoked.length, returnedClaims: returned.length };
    await audit(tx, { actor, action: "staff.deactivated", entityId: userId, changes });
    return { userId, ...changes };
  },
);

/** Give back access with the roles they had; claims stay in the queue (decision 6) */
export const staffReactivate = defineWrite(
  memberInput,
  { idempotent: { action: "staff.reactivate" }, before: freshAdmin },
  async (actor, { userId }, tx) => {
    await lock(tx, actor);
    const target = await targetOf(tx, userId);
    if (!target || !target.deactivatedAt) return rejected(STAFF_CHANGED);
    await tx
      .update(staffMembers)
      .set({ deactivatedAt: null })
      .where(eq(staffMembers.userId, userId));
    const roles = await rolesOf(tx, userId);
    await audit(tx, { actor, action: "staff.reactivated", entityId: userId, changes: { roles } });
    return { userId, roles };
  },
);
