import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ActionCard, KerbieActionTool } from "#/features/kerbie/display";
import type { Actor } from "#/server/auth/actor";
import { setKerbieEnabled } from "#/server/data/kerbie-settings";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, drivers, kerbieActions, policies, policyChanges } from "#/server/db/schema";
import {
  boughtCarPolicy,
  presetSubscription,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { fakeStripe } from "#/test/stripe-fake";

import { confirmKerbieAction, type DecideDeps } from "./decide";
import { proposeKerbieAction, type ProposeDeps } from "./propose";

// Confirm and Cancel on Kerbie's card (7.5, decisions 12 to 15): single use, the change and the
// action in one transaction, and every later tap told what became of it.

const NOW = new Date("2026-12-01T10:00:00Z");
const ctx = { headers: new Headers() };
const stripe = fakeStripe();
const jobs = { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true };
const proposeDeps: ProposeDeps = {
  now: NOW,
  occupations: async () => [{ key: "teacher", label: "Teacher" }],
};
const deps: DecideDeps = { now: NOW, stripe, jobs };

const ALEX_CARTER = {
  firstName: "Alex",
  lastName: "Carter",
  dateOfBirth: "1996-03-14",
  relationship: "partner",
  employmentStatus: "employed",
  occupation: "teacher",
  licenceType: "full_uk",
  licenceDate: "2015-06-01",
  noClaimsOrConvictions: true,
};

beforeAll(() => setUpPolicyWorld());
beforeEach(resetPolicyWorld);
afterAll(closeDb);

async function proposed(actor: Actor, tool: KerbieActionTool, input: unknown): Promise<ActionCard> {
  const out = await proposeKerbieAction(actor, tool, input, ctx, proposeDeps);
  if (!out.display || out.display.kind !== "action") throw new Error(JSON.stringify(out.model));
  return out.display;
}

async function decide(
  actor: Actor,
  actionId: string,
  decision: "confirm" | "cancel" = "confirm",
  idempotencyKey: string = randomUUID(),
  d: DecideDeps = deps,
) {
  const result = await confirmKerbieAction(
    actor,
    { input: { actionId, decision }, idempotencyKey },
    ctx,
    d,
  );
  if (!result.ok) throw new Error(`refused: ${result.error.message}`);
  return result.data;
}

async function actionRow(id: string) {
  const [row] = await getDb().select().from(kerbieActions).where(eq(kerbieActions.id, id));
  return row!;
}

async function versionOf(policyId: string) {
  const [row] = await getDb().select().from(policies).where(eq(policies.id, policyId));
  return row!.version;
}

async function monthly() {
  const bought = await boughtCarPolicy({ plan: "monthly" });
  await presetSubscription(stripe, bought.policy.quoteId);
  return bought;
}

describe("Confirm", () => {
  it("adds the driver, confirms the action and says what's done", async () => {
    const { actor, policy } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);

    expect(await decide(actor, card.actionId)).toEqual({
      result: "done",
      outcomeLine: "Alex Carter added to your car policy",
      priceLine: expect.stringMatching(/^Your price is now £\d+\.\d\d a month\.$/),
    });
    const row = await actionRow(card.actionId);
    expect(row.status).toBe("confirmed");
    expect(row.decidedAt).not.toBeNull();
    expect(await versionOf(policy.id)).toBe(2);
    const added = await getDb()
      .select()
      .from(drivers)
      .where(and(eq(drivers.quoteItemId, policy.quoteItemId), eq(drivers.firstName, "Alex")));
    expect(added.map((d) => d.lastName)).toContain("Carter");
    const [entry] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "kerbie.action_decided"));
    expect(entry!.changes).toEqual({
      action_id: card.actionId,
      decision: "confirm",
      result: "done",
    });
  });

  it("replays the first result for the same key, and says already done for a new one", async () => {
    const { actor, policy } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    const key = randomUUID();
    const first = await decide(actor, card.actionId, "confirm", key);
    expect(await decide(actor, card.actionId, "confirm", key)).toEqual(first);
    expect(await decide(actor, card.actionId)).toEqual({ result: "already_done" });
    expect(await versionOf(policy.id)).toBe(2);
  });

  it("rolls the change and the action back together when the transaction fails", async () => {
    const { actor, policy } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    await expect(
      decide(actor, card.actionId, "confirm", randomUUID(), {
        ...deps,
        afterConfirm: () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");
    expect((await actionRow(card.actionId)).status).toBe("proposed");
    expect(await versionOf(policy.id)).toBe(1);
    const [change] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.policyId, policy.id));
    expect(change!.status).toBe("priced");
  });

  it("treats another customer's action as not found", async () => {
    const { actor } = await monthly();
    const other = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    const result = await confirmKerbieAction(
      other.actor,
      { input: { actionId: card.actionId, decision: "confirm" }, idempotencyKey: randomUUID() },
      ctx,
      deps,
    ).catch((error: Error) => error);
    expect(result).toBeInstanceOf(Error);
    expect((await actionRow(card.actionId)).status).toBe("proposed");
  });

  it("expires a card from an earlier day", async () => {
    const { actor, policy } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    // Made the day before (the row's clock is the database's)
    await getDb()
      .update(kerbieActions)
      .set({ createdAt: new Date("2026-11-30T15:00:00Z") })
      .where(eq(kerbieActions.id, card.actionId));
    expect(await decide(actor, card.actionId)).toEqual({ result: "expired" });
    expect((await actionRow(card.actionId)).status).toBe("expired");
    const [dropped] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.policyId, policy.id));
    expect(dropped!.status).toBe("abandoned");
    expect(await versionOf(policy.id)).toBe(1);
  });

  it("refuses with the new price line when the policy changed since the card", async () => {
    const { actor, policy } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    await getDb().update(policies).set({ version: 2 }).where(eq(policies.id, policy.id));
    const result = await decide(actor, card.actionId);
    expect(result).toMatchObject({ result: "refused" });
    expect((await actionRow(card.actionId)).status).toBe("refused");
  });

  it("still confirms with Kerbie switched off", async () => {
    const { actor } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    await setKerbieEnabled(false, "test");
    expect(await decide(actor, card.actionId)).toMatchObject({ result: "done" });
    await setKerbieEnabled(true, "test");
  });
});

describe("Cancel", () => {
  it("abandons the priced change and leaves the policy as it was", async () => {
    const { actor, policy } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    expect(await decide(actor, card.actionId, "cancel")).toEqual({ result: "cancelled" });
    expect((await actionRow(card.actionId)).status).toBe("cancelled");
    const [change] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.policyId, policy.id));
    expect(change!.status).toBe("abandoned");
    expect(await decide(actor, card.actionId)).toEqual({ result: "cancelled" });
  });
});

describe("a change no longer priced", () => {
  it("lets Cancel win over expiry", async () => {
    const { actor } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    await getDb()
      .update(kerbieActions)
      .set({ createdAt: new Date("2026-11-30T15:00:00Z") })
      .where(eq(kerbieActions.id, card.actionId));
    expect(await decide(actor, card.actionId, "cancel")).toEqual({ result: "cancelled" });
  });

  it("says a change dropped elsewhere wasn't made, and never confirms it", async () => {
    const { actor, policy } = await monthly();
    const card = await proposed(actor, "addDriver", ALEX_CARTER);
    const changeId = (await actionRow(card.actionId)).changeId!;
    await getDb()
      .update(policyChanges)
      .set({ status: "abandoned" })
      .where(eq(policyChanges.id, changeId));
    expect(await decide(actor, card.actionId)).toEqual({ result: "not_made" });
    expect(await versionOf(policy.id)).toBe(1);
  });
});

describe("a top-up", () => {
  it("asks for payment, then says it's waiting, then not made once the payment is dropped", async () => {
    const { actor } = await boughtCarPolicy({ plan: "annual" });
    const card = await proposed(actor, "changeAddons", { add: ["breakdown_uk"], remove: [] });
    expect(card.state).toBe("needs_payment");

    const pay = await decide(actor, card.actionId);
    expect(pay).toMatchObject({ result: "pay", clientSecret: expect.stringMatching(/_secret$/) });
    expect((await actionRow(card.actionId)).status).toBe("confirmed");
    expect(await decide(actor, card.actionId)).toEqual({ result: "awaiting_payment" });

    const changeId = (await actionRow(card.actionId)).changeId!;
    await getDb()
      .update(policyChanges)
      .set({ status: "abandoned" })
      .where(eq(policyChanges.id, changeId));
    expect(await decide(actor, card.actionId)).toEqual({ result: "not_made" });
  });
});

describe("a change for review", () => {
  it("sends it on Confirm and links the referred change", async () => {
    const { actor } = await monthly();
    const card = await proposed(actor, "addDriver", {
      ...ALEX_CARTER,
      dateOfBirth: "1940-01-01",
      licenceDate: "1960-01-01",
    });
    expect(card.state).toBe("review");
    expect(await decide(actor, card.actionId)).toEqual({ result: "sent" });
    const row = await actionRow(card.actionId);
    expect(row.status).toBe("sent_for_review");
    const [change] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, row.changeId!));
    expect(change!.status).toBe("referred");
  });
});
