import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { NOT_FRESH, STAFF_CHANGED } from "#/features/staff/types";
import { CLOSURE_WINDOW_DAYS } from "#/server/account/constants";
import { resolveActor, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { requestHash } from "#/server/db/idempotency";
import {
  accountClosures,
  auditLog,
  claimEvents,
  claims,
  deletedRows,
  idempotencyKeys,
  sessions,
  staffMembers,
  staffRoles,
  users,
} from "#/server/db/schema";
import type { StaffRole } from "#/server/db/schema/values";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makeStaff, makeUser } from "#/test/factories";

import {
  staffAddMember,
  staffChangeRoles,
  staffDeactivate,
  staffListMembers,
  staffOpenClaimCount,
  staffReactivate,
} from "./staff-admin";

// Admins managing staff (6.8b)

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
});
afterEach(() => vi.unstubAllEnvs());

/** A staff member with a known email; `fresh` false makes the session's code over 2 hours old */
async function member(
  displayName: string,
  roles: StaffRole[],
  over: Parameters<typeof makeStaff>[0] & { email?: string } = {},
) {
  const { email, ...rest } = over;
  const user = await makeUser({
    email: email ?? `${displayName.toLowerCase().replace(/\s+/g, ".")}@kerb.example`,
    emailVerified: true,
  });
  return makeStaff({ roles, displayName, userId: user.id, ...rest });
}

async function actorOf(userId: string, verifiedAt = new Date()) {
  return (await resolveActor(getDb(), userId, { twoFactorVerifiedAt: verifiedAt }))!;
}

describe("staffListMembers", () => {
  it("lists active staff sorted by name with email, roles, dates and isYou for the viewer", async () => {
    const rosa = await member("Rosa Alvarez", ["admin"], { staffCode: "H-001" });
    await member("Sam Patel", ["claims_handler"], { staffCode: "H-004" });
    await member("Priya Shah", ["admin", "claims_handler"], { staffCode: "H-002" });
    const admin = await actorOf(rosa.userId);

    const { members } = await staffListMembers(admin, { status: "active" });

    expect(members.map((m) => m.displayName)).toEqual(["Priya Shah", "Rosa Alvarez", "Sam Patel"]);
    const priya = members[0]!;
    expect(priya).toMatchObject({
      staffCode: "H-002",
      email: "priya.shah@kerb.example",
      deactivatedAt: null,
      isYou: false,
    });
    expect([...priya.roles].sort()).toEqual(["admin", "claims_handler"]);
    expect(priya.startedAt).toBeInstanceOf(Date);
    expect(members.find((m) => m.displayName === "Rosa Alvarez")!.isYou).toBe(true);
  });

  it("lists deactivated staff on their own tab, with both counts", async () => {
    const rosa = await member("Rosa Alvarez", ["admin"]);
    await member("Sam Patel", ["claims_handler"]);
    await member("Lee Wong", ["claims_handler"], {
      startedAt: new Date("2026-11-02T09:00:00Z"),
      deactivatedAt: new Date("2026-12-01T09:00:00Z"),
    });
    const admin = await actorOf(rosa.userId);

    const listing = await staffListMembers(admin, { status: "deactivated" });

    expect(listing.members.map((m) => m.displayName)).toEqual(["Lee Wong"]);
    expect(listing.members[0]!.deactivatedAt).toEqual(new Date("2026-12-01T09:00:00Z"));
    expect(listing.counts).toEqual({ active: 2, deactivated: 1 });
  });

  it("refuses a claims handler", async () => {
    const sam = await member("Sam Patel", ["claims_handler"]);
    await expect(
      staffListMembers(await actorOf(sam.userId), { status: "active" }),
    ).rejects.toThrow();
  });
});

describe("staffOpenClaimCount", () => {
  it("counts received, assessing and approved only", async () => {
    const rosa = await member("Rosa Alvarez", ["admin"]);
    const sam = await member("Sam Patel", ["claims_handler"]);
    for (const status of ["draft", "received", "assessing", "approved", "declined", "settled"]) {
      await makeClaim({ status, assignedHandlerId: sam.userId });
    }
    const admin = await actorOf(rosa.userId);

    expect(await staffOpenClaimCount(admin, { userId: sam.userId })).toEqual({ count: 3 });
  });
});

// ---- The writes (Task 2) ----

const ctx = { headers: new Headers() };
type Write = typeof staffDeactivate;
const send = (write: Write, actor: Actor, input: unknown, key: string = randomUUID()) =>
  write(actor, { input, idempotencyKey: key }, ctx);

const add = (actor: Actor, input: unknown, key?: string) =>
  send(staffAddMember as unknown as Write, actor, input, key);
const changeRoles = (actor: Actor, input: unknown, key?: string) =>
  send(staffChangeRoles as unknown as Write, actor, input, key);
const deactivate = (actor: Actor, userId: string, key?: string) =>
  send(staffDeactivate, actor, { userId }, key);
const reactivate = (actor: Actor, userId: string, key?: string) =>
  send(staffReactivate as unknown as Write, actor, { userId }, key);

async function anAdmin(name = "Rosa Alvarez") {
  const rosa = await member(name, ["admin"]);
  return { rosa, admin: await actorOf(rosa.userId) };
}

/** A second admin with 2FA, so the viewer isn't the last one */
const backupAdmin = () => member("Priya Shah", ["admin"]);

async function rolesOf(userId: string) {
  const rows = await getDb().select().from(staffRoles).where(eq(staffRoles.userId, userId));
  return rows.map((r) => r.role).sort();
}

async function auditRows(action: string) {
  return getDb().select().from(auditLog).where(eq(auditLog.action, action));
}

describe("staffAddMember", () => {
  it("adds a verified account as claims handler with the next code and one staff.added row", async () => {
    const { rosa, admin } = await anAdmin();
    await getDb()
      .update(staffMembers)
      .set({ staffCode: "H-003" })
      .where(eq(staffMembers.userId, rosa.userId));
    const sam = await makeUser({ email: "sam.patel@kerb.example", emailVerified: true });

    const result = await add(admin, {
      email: "sam.patel@kerb.example",
      displayName: "Sam Patel",
      roles: ["claims_handler"],
    });

    expect(result).toEqual({
      ok: true,
      data: {
        userId: sam.id,
        staffCode: "H-004",
        roles: ["claims_handler"],
      },
    });
    expect(await rolesOf(sam.id)).toEqual(["claims_handler"]);
    const rows = await auditRows("staff.added");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorUserId: rosa.userId,
      entityId: sam.id,
      changes: { roles: ["claims_handler"] },
    });
  });

  it("finds the email ignoring case and spaces, and trims the name", async () => {
    const { admin } = await anAdmin();
    const sam = await makeUser({ email: "sam.patel@kerb.example", emailVerified: true });
    const result = await add(admin, {
      email: "  Sam.Patel@Kerb.example ",
      displayName: "  Sam Patel ",
      roles: ["admin"],
    });
    expect(result).toMatchObject({ ok: true, data: { userId: sam.id } });
    const [row] = await getDb().select().from(staffMembers).where(eq(staffMembers.userId, sam.id));
    expect(row!.displayName).toBe("Sam Patel");
  });

  it.each([
    ["no account", null, "No account uses that email. They need to sign up first."],
    ["unverified", "unverified", "That account hasn't confirmed its email yet."],
    ["closing", "closing", "That account is being closed."],
    ["closed", "closed", "That account is being closed."],
    ["active staff", "staff", "They're already staff."],
    ["deactivated staff", "deactivated", "They're deactivated staff. Reactivate them instead."],
  ])("refuses %s on the email field", async (_name, kind, message) => {
    const { admin } = await anAdmin();
    if (kind !== null) {
      const user = await makeUser({
        email: "sam.patel@kerb.example",
        emailVerified: kind !== "unverified",
      });
      if (kind === "closing" || kind === "closed") {
        await getDb()
          .insert(accountClosures)
          .values({
            userId: user.id,
            requestedAt: new Date("2026-11-01T09:00:00Z"),
            closesAt: new Date(
              Date.parse("2026-11-01T09:00:00Z") + CLOSURE_WINDOW_DAYS * 86_400_000,
            ),
            closedAt: kind === "closed" ? new Date("2026-12-01T09:00:00Z") : null,
          });
      }
      if (kind === "staff") await makeStaff({ userId: user.id });
      if (kind === "deactivated") {
        await makeStaff({
          userId: user.id,
          startedAt: new Date("2026-01-01T00:00:00Z"),
          deactivatedAt: new Date("2026-02-01T00:00:00Z"),
        });
      }
    }
    const result = await add(admin, {
      email: "sam.patel@kerb.example",
      displayName: "Sam Patel",
      roles: ["claims_handler"],
    });
    expect(result).toEqual({
      ok: false,
      error: { code: "VALIDATION", message, fields: { email: message } },
    });
    expect(await auditRows("staff.added")).toHaveLength(0);
  });

  it("refuses a blank or 41-character display name, and no roles", async () => {
    const { admin } = await anAdmin();
    await makeUser({ email: "sam.patel@kerb.example", emailVerified: true });
    const base = { email: "sam.patel@kerb.example", displayName: "Sam Patel", roles: ["admin"] };
    const blank = await add(admin, { ...base, displayName: "   " });
    expect(blank).toMatchObject({
      ok: false,
      error: { fields: { displayName: "Enter a display name." } },
    });
    const long = await add(admin, { ...base, displayName: "x".repeat(41) });
    expect(long).toMatchObject({
      ok: false,
      error: { fields: { displayName: "Use 40 characters or fewer." } },
    });
    const none = await add(admin, { ...base, roles: [] });
    expect(none).toMatchObject({
      ok: false,
      error: { fields: { roles: "Choose at least one role." } },
    });
  });

  it('says "No staff codes left." once H-999 is taken', async () => {
    const { rosa, admin } = await anAdmin();
    await getDb()
      .update(staffMembers)
      .set({ staffCode: "H-999" })
      .where(eq(staffMembers.userId, rosa.userId));
    await makeUser({ email: "sam.patel@kerb.example", emailVerified: true });
    const result = await add(admin, {
      email: "sam.patel@kerb.example",
      displayName: "Sam Patel",
      roles: ["admin"],
    });
    expect(result).toMatchObject({ ok: false, error: { message: "No staff codes left." } });
  });

  it("keeps no plain email in the stored request hash", async () => {
    const { rosa, admin } = await anAdmin();
    await makeUser({ email: "sam.patel@kerb.example", emailVerified: true });
    const input = { email: "sam.patel@kerb.example", displayName: "Sam Patel", roles: ["admin"] };
    const key = randomUUID();
    await add(admin, input, key);
    const [row] = await getDb()
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, rosa.userId), eq(idempotencyKeys.key, key)));
    expect(row!.requestHash).not.toBe(requestHash("staff.add", input));
  });
});

describe("staffChangeRoles", () => {
  it("adds and removes roles, audits {added, removed}, and the removal reaches deleted_rows", async () => {
    const { admin } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler"]);
    const result = await changeRoles(admin, {
      userId: sam.userId,
      seenRoles: ["claims_handler"],
      roles: ["admin"],
    });
    expect(result).toEqual({ ok: true, data: { userId: sam.userId, roles: ["admin"] } });
    expect(await rolesOf(sam.userId)).toEqual(["admin"]);
    const [row] = await auditRows("staff.roles_changed");
    expect(row!.changes).toEqual({ added: ["admin"], removed: ["claims_handler"] });
    const gone = await getDb()
      .select()
      .from(deletedRows)
      .where(
        and(
          eq(deletedRows.tableName, "staff_roles"),
          eq(deletedRows.rowId, `${sam.userId}:claims_handler`),
        ),
      );
    expect(gone).toHaveLength(1);
  });

  it("gives STAFF_CHANGED when the roles aren't the ones the admin saw, and writes nothing", async () => {
    const { admin } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler", "admin"]);
    const result = await changeRoles(admin, {
      userId: sam.userId,
      seenRoles: ["claims_handler"],
      roles: ["admin"],
    });
    expect(result).toMatchObject({ ok: false, error: { message: STAFF_CHANGED } });
    expect(await rolesOf(sam.userId)).toEqual(["admin", "claims_handler"]);
    expect(await auditRows("staff.roles_changed")).toHaveLength(0);
  });

  it("gives STAFF_CHANGED for a deactivated member", async () => {
    const { admin } = await anAdmin();
    const lee = await member("Lee Wong", ["claims_handler"], {
      startedAt: new Date("2026-01-01T00:00:00Z"),
      deactivatedAt: new Date("2026-02-01T00:00:00Z"),
    });
    const result = await changeRoles(admin, {
      userId: lee.userId,
      seenRoles: ["claims_handler"],
      roles: ["admin"],
    });
    expect(result).toMatchObject({ ok: false, error: { message: STAFF_CHANGED } });
  });

  it("refuses an admin removing their own admin role", async () => {
    const { rosa, admin } = await anAdmin();
    await backupAdmin();
    const result = await changeRoles(admin, {
      userId: rosa.userId,
      seenRoles: ["admin"],
      roles: ["claims_handler"],
    });
    expect(result).toMatchObject({
      ok: false,
      error: { message: "You can't remove your own admin access." },
    });
    expect(await rolesOf(rosa.userId)).toEqual(["admin"]);
  });
});

describe("staffDeactivate", () => {
  it("ends every session, returns only open claims with a bumped version and a note, and audits", async () => {
    const { rosa, admin } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler"]);
    for (const n of [1, 2]) {
      await getDb()
        .insert(sessions)
        .values({
          id: `s${n}`,
          token: `t${n}`,
          userId: sam.userId,
          expiresAt: new Date(Date.now() + 86_400_000),
        });
    }
    for (const status of ["draft", "received", "assessing", "approved", "declined", "settled"]) {
      await makeClaim({ status, assignedHandlerId: sam.userId });
    }

    const result = await deactivate(admin, sam.userId);

    expect(result).toEqual({
      ok: true,
      data: { userId: sam.userId, revokedSessions: 2, returnedClaims: 3 },
    });
    const [row] = await getDb()
      .select()
      .from(staffMembers)
      .where(eq(staffMembers.userId, sam.userId));
    expect(row!.deactivatedAt).toBeInstanceOf(Date);
    expect(
      await getDb().select().from(sessions).where(eq(sessions.userId, sam.userId)),
    ).toHaveLength(0);
    const all = await getDb().select().from(claims);
    for (const claim of all) {
      const open = ["received", "assessing", "approved"].includes(claim.status);
      expect(claim.assignedHandlerId).toBe(open ? null : sam.userId);
      expect(claim.version).toBe(open ? 2 : 1);
    }
    const notes = await getDb().select().from(claimEvents).where(eq(claimEvents.type, "note"));
    expect(notes).toHaveLength(3);
    expect(notes[0]).toMatchObject({
      visibility: "internal",
      note: "Returned to the queue: Sam Patel was deactivated",
      actorUserId: rosa.userId,
    });
    const [audited] = await auditRows("staff.deactivated");
    expect(audited!.changes).toEqual({ revokedSessions: 2, returnedClaims: 3 });
  });

  it("makes the member's next actor a plain user", async () => {
    const { admin } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler"]);
    await deactivate(admin, sam.userId);
    const next = await resolveActor(getDb(), sam.userId, { twoFactorVerifiedAt: new Date() });
    expect(next!.staff).toBeNull();
  });

  it("gives STAFF_CHANGED when already deactivated", async () => {
    const { admin } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler"]);
    await deactivate(admin, sam.userId);
    const again = await deactivate(admin, sam.userId);
    expect(again).toMatchObject({ ok: false, error: { message: STAFF_CHANGED } });
    expect(await auditRows("staff.deactivated")).toHaveLength(1);
  });

  it("refuses an admin deactivating themselves", async () => {
    const { rosa, admin } = await anAdmin();
    await backupAdmin();
    const result = await deactivate(admin, rosa.userId);
    expect(result).toMatchObject({
      ok: false,
      error: { message: "You can't remove your own admin access." },
    });
  });
});

describe("staffReactivate", () => {
  it("clears deactivated_at, keeps roles and code, audits {roles}, and reassigns no claims", async () => {
    const { admin } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler"], { staffCode: "H-004" });
    const claim = await makeClaim({ status: "assessing", assignedHandlerId: sam.userId });
    await deactivate(admin, sam.userId);

    const result = await reactivate(admin, sam.userId);

    expect(result).toEqual({ ok: true, data: { userId: sam.userId, roles: ["claims_handler"] } });
    const [row] = await getDb()
      .select()
      .from(staffMembers)
      .where(eq(staffMembers.userId, sam.userId));
    expect(row).toMatchObject({ deactivatedAt: null, staffCode: "H-004" });
    const [after] = await getDb().select().from(claims).where(eq(claims.id, claim.id));
    expect(after!.assignedHandlerId).toBeNull();
    const [audited] = await auditRows("staff.reactivated");
    expect(audited!.changes).toEqual({ roles: ["claims_handler"] });
  });

  it("gives STAFF_CHANGED when already active", async () => {
    const { admin } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler"]);
    expect(await reactivate(admin, sam.userId)).toMatchObject({
      ok: false,
      error: { message: STAFF_CHANGED },
    });
  });
});

describe("the last admin", () => {
  // The acting admin is checked again under the lock (checkpoint review I1), so the actor always
  // counts as one usable admin and the self guard covers the rest: the last-admin guard stays as
  // a backstop. These tests pin what holds from the outside.

  it("an admin who turned off 2FA can't act, so can't remove the only usable admin", async () => {
    const { rosa } = await anAdmin();
    const priya = await member("Priya Shah", ["admin"]);
    const priyaActor = await actorOf(priya.userId);
    await getDb().update(users).set({ twoFactorEnabled: false }).where(eq(users.id, priya.userId));

    await expect(
      changeRoles(priyaActor, {
        userId: rosa.userId,
        seenRoles: ["admin"],
        roles: ["claims_handler"],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deactivate(priyaActor, rosa.userId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await rolesOf(rosa.userId)).toEqual(["admin"]);
  });

  it("lets exactly one of two admins demoting each other at once succeed", async () => {
    const { rosa, admin } = await anAdmin();
    const priya = await backupAdmin();
    const priyaActor = await actorOf(priya.userId);

    const results = await Promise.allSettled([
      changeRoles(admin, { userId: priya.userId, seenRoles: ["admin"], roles: ["claims_handler"] }),
      changeRoles(priyaActor, {
        userId: rosa.userId,
        seenRoles: ["admin"],
        roles: ["claims_handler"],
      }),
    ]);

    const succeeded = results.filter((r) => r.status === "fulfilled" && r.value.ok);
    expect(succeeded).toHaveLength(1);
    const admins = await getDb().select().from(staffRoles).where(eq(staffRoles.role, "admin"));
    expect(admins).toHaveLength(1);
  });
});

describe("a fresh code", () => {
  it("is needed: an old one gets NOT_FRESH and writes nothing; the same key then succeeds once", async () => {
    const { rosa } = await anAdmin();
    const sam = await member("Sam Patel", ["claims_handler"]);
    const stale = await actorOf(rosa.userId, new Date(Date.now() - 3 * 60 * 60 * 1000));
    const key = randomUUID();

    const first = await deactivate(stale, sam.userId, key);
    expect(first).toEqual({
      ok: false,
      error: { code: "VALIDATION", message: NOT_FRESH, fields: {} },
    });
    expect(await auditRows("staff.deactivated")).toHaveLength(0);

    const fresh = await actorOf(rosa.userId);
    const second = await deactivate(fresh, sam.userId, key);
    expect(second.ok).toBe(true);
    const third = await deactivate(fresh, sam.userId, key);
    expect(third).toEqual(second);
    expect(await auditRows("staff.deactivated")).toHaveLength(1);
  });
});

describe("access", () => {
  it("refuses a customer and a claims handler every write", async () => {
    const customer = await makeCustomer();
    const sam = await member("Sam Patel", ["claims_handler"]);
    const lee = await member("Lee Wong", ["claims_handler"]);
    for (const actor of [await actorOf(customer.userId), await actorOf(sam.userId)]) {
      await expect(deactivate(actor, lee.userId)).rejects.toBeInstanceOf(AuthzError);
      await expect(reactivate(actor, lee.userId)).rejects.toBeInstanceOf(AuthzError);
      await expect(
        changeRoles(actor, { userId: lee.userId, seenRoles: ["claims_handler"], roles: ["admin"] }),
      ).rejects.toBeInstanceOf(AuthzError);
      await expect(
        add(actor, { email: "x@kerb.example", displayName: "X", roles: ["admin"] }),
      ).rejects.toBeInstanceOf(AuthzError);
    }
  });
});

describe("an admin who lost access while their page was open", () => {
  it("can't make a staff change with the access they had when the request began", async () => {
    const { admin } = await anAdmin();
    const priya = await backupAdmin();
    const sam = await member("Sam Patel", ["claims_handler"]);
    // Priya's request began while she was an admin; Rosa deactivates her before it runs
    const priyaBefore = await actorOf(priya.userId);
    expect((await deactivate(admin, priya.userId)).ok).toBe(true);

    await expect(deactivate(priyaBefore, sam.userId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const [row] = await getDb()
      .select()
      .from(staffMembers)
      .where(eq(staffMembers.userId, sam.userId));
    expect(row!.deactivatedAt).toBeNull();
  });
});
