import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CLOSURE_WINDOW_DAYS } from "#/server/account/constants";
import type { AuditAction } from "#/server/audit/actions";
import { audit } from "#/server/audit/audit";
import { resolveActor, type Actor } from "#/server/auth/actor";
import { AuthzError, RateLimitError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { accountClosures } from "#/server/db/schema";
import type { StaffRole } from "#/server/db/schema/values";
import { withTx } from "#/server/db/tx";
import { env } from "#/test/auth";
import { ANCHOR_PREFIX } from "#/server/audit/anchor";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { tamper, truncateAll } from "#/test/db";
import { makeStaff, makeUser } from "#/test/factories";

import {
  auditFindPerson,
  auditLastCheck,
  auditList,
  auditPersonLabel,
  auditStaffPeople,
  auditVerify,
} from "./audit-viewer";

// Admins reading the audit log (6.8c)

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function member(displayName: string, roles: StaffRole[], staffCode: string) {
  const user = await makeUser({
    email: `${displayName.toLowerCase().replace(/\s+/g, ".")}@kerb.example`,
    emailVerified: true,
  });
  return makeStaff({ roles, displayName, staffCode, userId: user.id });
}

async function actorOf(userId: string) {
  return (await resolveActor(getDb(), userId, { twoFactorVerifiedAt: new Date() }))!;
}

/** A user id that has no users row: an account deleted since */
const gone: Actor = {
  userId: "deleted-user-1",
  customerId: null,
  staff: null,
  twoFactor: { enabled: false, verifiedAt: null },
};

async function write(
  actor: Actor | null,
  action: AuditAction,
  entityId: string,
  extra: { changes?: Record<string, never> | Record<string, unknown>; reason?: string } = {},
) {
  return withTx(getDb(), (tx) =>
    audit(tx, {
      actor,
      action,
      entityId,
      changes: extra.changes as never,
      reason: extra.reason,
    }),
  );
}

/** Rosa the admin, Sam the handler, Jane a customer, Carl a closed customer */
async function world() {
  const rosa = await member("Rosa Alvarez", ["admin"], "H-001");
  const sam = await member("Sam Patel", ["claims_handler"], "H-004");
  const jane = await makeUser({ email: "jane@example.com", emailVerified: true });
  const carl = await makeUser({ email: "carl@example.com", emailVerified: true });
  await getDb()
    .insert(accountClosures)
    .values({
      userId: carl.id,
      requestedAt: new Date("2026-11-01T09:00:00Z"),
      closesAt: new Date(Date.parse("2026-11-01T09:00:00Z") + CLOSURE_WINDOW_DAYS * 86_400_000),
      closedAt: new Date("2026-12-01T09:00:00Z"),
    });
  return {
    rosa: await actorOf(rosa.userId),
    sam: await actorOf(sam.userId),
    jane: await actorOf(jane.id),
    // A closed account can't sign in, so resolveActor gives null: its old rows still name it
    carl: { ...gone, userId: carl.id } satisfies Actor,
  };
}

describe("auditList", () => {
  it("lists newest first, 50 a page, with an older cursor and no newer cursor on the first page", async () => {
    const { rosa, sam } = await world();
    for (let i = 0; i < 60; i++) await write(sam, "claim.viewed", `claim-${i}`);

    const page = await auditList(rosa, { filters: {} });

    expect(page.rows).toHaveLength(50);
    expect(page.rows[0]!.entityId).toBe("claim-59");
    expect(page.rows[0]!.id).toBeGreaterThan(page.rows[1]!.id);
    expect(page.newer).toBeNull();
    expect(page.older).toBe(page.rows[49]!.id);

    const last = await auditList(rosa, { filters: {}, before: page.older! });
    expect(last.rows).toHaveLength(10);
    expect(last.older).toBeNull();
    expect(last.newer).toBe(last.rows[0]!.id);
  });

  it("older then newer returns the first page exactly", async () => {
    const { rosa, sam, jane } = await world();
    for (let i = 0; i < 120; i++) {
      await write(i % 2 ? sam : jane, "claim.viewed", `claim-${i}`);
    }
    const filters = { person: sam.userId };

    const first = await auditList(rosa, { filters });
    const second = await auditList(rosa, { filters, before: first.older! });
    const back = await auditList(rosa, { filters, after: second.newer! });

    expect(first.rows).toHaveLength(50);
    expect(second.rows).toHaveLength(10);
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(60);
    expect(back.rows.map((r) => r.id)).toEqual(first.rows.map((r) => r.id));
    expect(back.newer).toBeNull();
  });

  it("person matches rows they did and rows about their account, not rows about their claims", async () => {
    const { rosa, sam, jane } = await world();
    await write(jane, "claim.submitted", "claim-j");
    await write(sam, "claim.viewed", "claim-j");
    await write(null, "account.closed", jane.userId);
    await write(rosa, "staff.added", sam.userId);

    const { rows } = await auditList(rosa, { filters: { person: jane.userId } });

    expect(rows.map((r) => r.action)).toEqual(["account.closed", "claim.submitted"]);
  });

  it("action filters one action and a whole area", async () => {
    const { rosa, sam } = await world();
    await write(sam, "claim.viewed", "c1");
    await write(rosa, "staff.added", sam.userId);
    await write(rosa, "staff.deactivated", sam.userId);

    const one = await auditList(rosa, { filters: { action: "staff.added" } });
    const area = await auditList(rosa, { filters: { action: "staff" } });
    const unknown = await auditList(rosa, { filters: { action: "nope" } });

    expect(one.rows.map((r) => r.action)).toEqual(["staff.added"]);
    expect(area.rows.map((r) => r.action)).toEqual(["staff.deactivated", "staff.added"]);
    expect(unknown.rows).toHaveLength(3);
  });

  it("record filters type alone and type with id", async () => {
    const { rosa, sam } = await world();
    await write(sam, "claim.viewed", "c1");
    await write(sam, "claim.viewed", "c2");
    await write(rosa, "staff.added", sam.userId);

    const type = await auditList(rosa, { filters: { type: "claim" } });
    const record = await auditList(rosa, { filters: { type: "claim", id: "c2" } });

    expect(type.rows.map((r) => r.entityId)).toEqual(["c2", "c1"]);
    expect(record.rows.map((r) => r.entityId)).toEqual(["c2"]);
  });

  it("from and to are UK days, inclusive", async () => {
    const { rosa, sam } = await world();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-30T22:30:00Z")); // 23:30 on 30 Jun in the UK
    await write(sam, "claim.viewed", "june");
    vi.setSystemTime(new Date("2026-06-30T23:30:00Z")); // 00:30 on 1 Jul in the UK
    await write(sam, "claim.viewed", "july");
    vi.useRealTimers();

    const july = await auditList(rosa, { filters: { from: "2026-07-01", to: "2026-07-01" } });
    const june = await auditList(rosa, { filters: { to: "2026-06-30" } });

    expect(july.rows.map((r) => r.entityId)).toEqual(["july"]);
    expect(june.rows.map((r) => r.entityId)).toEqual(["june"]);
  });

  it("drops days Postgres can't hold instead of failing (year 0, 31 Dec 9999)", async () => {
    const { rosa, sam } = await world();
    await write(sam, "claim.viewed", "c1");

    const page = await auditList(rosa, { filters: { from: "0000-01-01", to: "9999-12-31" } });

    expect(page.rows.map((r) => r.entityId)).toEqual(["c1"]);
  });

  it("an area holding an underscore matches only its own actions", async () => {
    const { rosa, jane } = await world();
    await write(jane, "two_factor.disabled", jane.userId);
    await write(rosa, "staff.added", jane.userId);

    const { rows } = await auditList(rosa, { filters: { action: "two_factor" } });

    expect(rows.map((r) => r.action)).toEqual(["two_factor.disabled"]);
  });

  it('actors resolve to staff "{name} ({code})", Customer, System, Closed account, Deleted account', async () => {
    const { rosa, sam, jane, carl } = await world();
    await write(sam, "claim.viewed", "c1");
    await write(jane, "claim.submitted", "c2");
    await write(null, "policy.renewal_offered", "p1");
    await write(carl, "account.closure_requested", carl.userId);
    await write(gone, "account.deleted", gone.userId);

    const { rows } = await auditList(rosa, { filters: {} });

    expect(rows.map((r) => [r.actor.kind, r.actor.label, r.actor.userId])).toEqual([
      ["deleted", "Deleted account", gone.userId],
      ["closed", "Closed account", carl.userId],
      ["system", "System", null],
      ["customer", "Customer", jane.userId],
      ["staff", "Sam Patel (H-004)", sam.userId],
    ]);
  });

  it('role labels read "Admin, Claims handler" and "Customer"', async () => {
    const both = await member("Priya Shah", ["admin", "claims_handler"], "H-002");
    const priya = await actorOf(both.userId);
    const { jane } = await world();
    await write(priya, "claim.viewed", "c1");
    await write(jane, "claim.submitted", "c2");
    await write(null, "policy.renewal_offered", "p1");

    const { rows } = await auditList(priya, { filters: {} });

    expect(rows.map((r) => r.roleLabel)).toEqual([null, "Customer", "Admin, Claims handler"]);
  });

  it("description comes from AUDIT_ACTIONS, with changes, reason and request", async () => {
    const { rosa, sam } = await world();
    await write(rosa, "staff.deactivated", sam.userId, {
      changes: { revokedSessions: 2, returnedClaims: 3 },
      reason: "Left Kerb",
    });

    const [row] = (await auditList(rosa, { filters: {} })).rows;

    expect(row).toMatchObject({
      action: "staff.deactivated",
      description: "An admin deactivated a staff member, ending their sessions",
      entityType: "user",
      entityId: sam.userId,
      changes: { revokedSessions: 2, returnedClaims: 3 },
      reason: "Left Kerb",
    });
    expect(row!.createdAt).toBeInstanceOf(Date);
    expect(row).not.toHaveProperty("hash");
    expect(row).not.toHaveProperty("ipHash");
  });

  it("a customer and a claims handler are refused", async () => {
    const { sam, jane } = await world();
    await expect(auditList(sam, { filters: {} })).rejects.toBeInstanceOf(AuthzError);
    await expect(auditList(jane, { filters: {} })).rejects.toBeInstanceOf(AuthzError);
  });
});

describe("people", () => {
  it('auditFindPerson matches " Jane@Example.com " and refuses an unknown email', async () => {
    const { rosa, jane } = await world();

    expect(await auditFindPerson(rosa, { email: " Jane@Example.com " })).toEqual({
      userId: jane.userId,
    });
    expect(await auditFindPerson(rosa, { email: "nobody@example.com" })).toEqual({
      error: "not_found",
    });
  });

  it("the 31st lookup in an hour is rate limited", async () => {
    const { rosa } = await world();
    for (let i = 0; i < 30; i++) await auditFindPerson(rosa, { email: "nobody@example.com" });

    await expect(auditFindPerson(rosa, { email: "nobody@example.com" })).rejects.toBeInstanceOf(
      RateLimitError,
    );
  });

  it("auditStaffPeople lists active and deactivated staff, sorted by name", async () => {
    const { rosa } = await world();
    const lee = await member("Lee Wong", ["claims_handler"], "H-007");
    const { staffMembers } = await import("#/server/db/schema");
    const { eq } = await import("drizzle-orm");
    await getDb()
      .update(staffMembers)
      // After started_at, which the database sets to the microsecond
      .set({ deactivatedAt: new Date(Date.now() + 60_000) })
      .where(eq(staffMembers.userId, lee.userId));

    const people = await auditStaffPeople(rosa, {});

    expect(people.map((p) => [p.label, p.deactivated])).toEqual([
      ["Lee Wong (H-007)", true],
      ["Rosa Alvarez (H-001)", false],
      ["Sam Patel (H-004)", false],
    ]);
    expect(people.every((p) => p.kind === "staff")).toBe(true);
  });

  it("auditPersonLabel labels staff, a customer, a closed account and a deleted id", async () => {
    const { rosa, sam, jane, carl } = await world();

    expect(await auditPersonLabel(rosa, { userId: sam.userId })).toMatchObject({
      kind: "staff",
      label: "Sam Patel (H-004)",
    });
    expect(await auditPersonLabel(rosa, { userId: jane.userId })).toMatchObject({
      kind: "customer",
      label: "Customer",
    });
    expect(await auditPersonLabel(rosa, { userId: carl.userId })).toMatchObject({
      kind: "closed",
    });
    expect(await auditPersonLabel(rosa, { userId: "deleted-user-1" })).toMatchObject({
      kind: "deleted",
      label: "Deleted account",
    });
  });

  it("auditLastCheck returns the newest audit.verified row, or null", async () => {
    const { rosa } = await world();
    expect(await auditLastCheck(rosa, {})).toBeNull();

    await write(rosa, "audit.verified", "1", { changes: { ok: false } });
    await write(rosa, "audit.verified", "2", { changes: { ok: true } });

    expect(await auditLastCheck(rosa, {})).toMatchObject({
      byLabel: "Rosa Alvarez (H-001)",
      ok: true,
    });
  });
});

describe("auditVerify", () => {
  const rowsOf = async () =>
    (
      await getDb().$client.query<{ id: string; hash: string; key_version: string }>(
        "select id, hash, key_version from audit_log order by id",
      )
    ).rows;

  /** An anchor for a row, as the daily job writes it */
  async function anchor(store: MemoryObjectStore, day: string, rowId: string, genesis?: string) {
    const rows = await rowsOf();
    const row = rows.find((r) => r.id === rowId)!;
    await store.putObject(
      `${ANCHOR_PREFIX}${day}.json`,
      JSON.stringify({
        lastId: Number(row.id),
        lastHash: row.hash,
        keyVersion: row.key_version,
        genesisHash: genesis ?? rows[0]!.hash,
        anchoredAt: `${day}T03:00:00.000Z`,
      }),
      "application/json",
    );
  }

  async function verifiedRows() {
    return (
      await getDb().$client.query<{ entity_id: string; changes: Record<string, unknown> }>(
        "select entity_id, changes from audit_log where action = 'audit.verified' order by id",
      )
    ).rows;
  }

  it("an intact chain gives ok with rows and anchors, and writes one audit.verified row", async () => {
    const { rosa, sam } = await world();
    for (let i = 0; i < 3; i++) await write(sam, "claim.viewed", `c${i}`);
    const store = new MemoryObjectStore();
    await anchor(store, "2026-12-03", (await rowsOf())[1]!.id);

    const result = await auditVerify(rosa, { store });

    expect(result).toMatchObject({ ok: true, rows: 3, anchors: 1, otherChains: 0 });
    const last = (await rowsOf())[2]!.id;
    expect(await verifiedRows()).toEqual([
      { entity_id: last, changes: { ok: true, rows: 3, anchors: 1 } },
    ]);
  });

  it("an altered row gives hash_mismatch at that row and is still audited", async () => {
    const { rosa, sam } = await world();
    for (let i = 0; i < 3; i++) await write(sam, "claim.viewed", `c${i}`);
    const altered = Number((await rowsOf())[1]!.id);
    await tamper("update audit_log set reason = 'edited' where id = $1", [altered]);

    const result = await auditVerify(rosa, { store: new MemoryObjectStore() });

    expect(result).toMatchObject({
      ok: false,
      kind: "chain",
      rowId: altered,
      reason: "hash_mismatch",
    });
    expect(await verifiedRows()).toEqual([
      {
        entity_id: String(altered),
        changes: { ok: false, failedRowId: altered, reason: "hash_mismatch" },
      },
    ]);
  });

  it("an anchor whose row is gone gives an anchor failure with its day", async () => {
    const { rosa, sam } = await world();
    for (let i = 0; i < 3; i++) await write(sam, "claim.viewed", `c${i}`);
    const store = new MemoryObjectStore();
    const newest = (await rowsOf())[2]!.id;
    await anchor(store, "2026-12-03", newest);
    await tamper("delete from audit_log where id = $1", [newest]);

    const result = await auditVerify(rosa, { store });

    expect(result).toMatchObject({
      ok: false,
      kind: "anchor",
      anchorDay: "2026-12-03",
      reason: "anchor_row_missing",
    });
    expect((await verifiedRows())[0]).toMatchObject({
      entity_id: "0",
      changes: { ok: false, failedRowId: null, reason: "anchor_row_missing" },
    });
  });

  it("anchors of another chain are counted in otherChains", async () => {
    const { rosa, sam } = await world();
    await write(sam, "claim.viewed", "c1");
    const store = new MemoryObjectStore();
    await anchor(store, "2026-11-01", (await rowsOf())[0]!.id, "a".repeat(64));

    expect(await auditVerify(rosa, { store })).toMatchObject({
      ok: true,
      anchors: 0,
      otherChains: 1,
    });
  });

  it("an empty log gives ok with 0 rows", async () => {
    const { rosa } = await world();

    expect(await auditVerify(rosa, { store: new MemoryObjectStore() })).toMatchObject({
      ok: true,
      rows: 0,
      anchors: 0,
    });
    expect(await verifiedRows()).toEqual([
      { entity_id: "0", changes: { ok: true, rows: 0, anchors: 0 } },
    ]);
  });

  it("a customer and a claims handler are refused, and nothing is written", async () => {
    const { sam, jane } = await world();
    await expect(auditVerify(sam)).rejects.toBeInstanceOf(AuthzError);
    await expect(auditVerify(jane)).rejects.toBeInstanceOf(AuthzError);
    expect(await verifiedRows()).toEqual([]);
  });
});
