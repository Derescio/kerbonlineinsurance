import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CANT_CHANGE_ONLINE, ONE_WAITING } from "#/features/policy-changes/copy";
import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import type { Actor } from "#/server/auth/actor";
import { getMyPolicy } from "#/server/data/policies";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, drivers, policyChanges, underwritingDecisions } from "#/server/db/schema";
import {
  boughtCarPolicy,
  presetSubscription,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { fakeStripe } from "#/test/stripe-fake";

import {
  confirmMyPolicyChange,
  priceMyPolicyChange,
  sendMyChangeForReview,
  withdrawMyChange,
} from "./writes";

// Sending a referred change for review (6.11b, decisions 1 to 5): only the change itself can be
// referred, one waits per policy, the customer can withdraw it, and any change that applies makes
// it stale.

const CHANGE_AT = new Date("2027-02-20T10:00:00Z");
const ctx = { headers: new Headers() };
const stripe = fakeStripe();
const deps = {
  now: CHANGE_AT,
  stripe,
  jobs: { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true },
};

/** A driver aged 87 on CHANGE_AT: refer_age_min is 80 on car v1 */
const OLD_DRIVER = {
  kind: "driver_added",
  driver: {
    firstName: "Joy",
    lastName: "Okafor",
    dateOfBirth: "1940-01-01",
    relationship: "partner",
    employmentStatus: "employed",
    // The form field the schema reads (6.3b's dialog sends it as status)
    status: "employed",
    occupation: "teacher",
    licenceType: "full_uk",
    licenceDate: "1960-01-01",
    noClaimsConfirmed: true,
  },
};
const YOUNGER_DRIVER = {
  kind: "driver_added",
  driver: {
    ...OLD_DRIVER.driver,
    dateOfBirth: "1989-11-02",
    licenceDate: "2015-06-01",
  },
};
const MORE_EXCESS: PolicyChangeRequest = {
  kind: "cover",
  coverLevel: "comprehensive",
  addons: [],
  voluntaryExcessPence: 10_000,
};

beforeAll(() => setUpPolicyWorld());
beforeEach(resetPolicyWorld);
afterAll(closeDb);

async function monthlyPolicy() {
  const bought = await boughtCarPolicy({ plan: "monthly" });
  await presetSubscription(stripe, bought.policy.quoteId);
  return bought;
}

async function send(actor: Actor, reference: string, change: unknown) {
  const result = await sendMyChangeForReview(
    actor,
    { input: { reference, change }, idempotencyKey: randomUUID() },
    ctx,
    deps,
  );
  if (!result.ok) throw new Error(`send refused: ${JSON.stringify(result.error)}`);
  return result.data;
}

async function changesOf(policyId: string) {
  return getDb().select().from(policyChanges).where(eq(policyChanges.policyId, policyId));
}

describe("sending a change for review", () => {
  it("writes the referred row and the rater's decision, and audits", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const sent = await send(actor, policy.reference, OLD_DRIVER);
    expect(sent.status).toBe("sent");
    if (sent.status !== "sent") return;

    const [row] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, sent.changeId));
    expect(row).toMatchObject({
      status: "referred",
      outcome: "referred",
      reasonCode: "driver_age",
      kind: "driver_added",
      fromVersion: 1,
    });
    const decisions = await getDb()
      .select()
      .from(underwritingDecisions)
      .where(eq(underwritingDecisions.policyChangeId, sent.changeId));
    expect(decisions).toEqual([
      expect.objectContaining({
        quoteItemId: null,
        outcome: "referred",
        reasonCode: "driver_age",
        decidedBy: null,
      }),
    ]);
    const [entry] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "policy.change_referred"));
    expect(entry!.entityId).toBe(policy.id);
    expect(JSON.stringify(entry!.changes)).not.toContain("Joy");
  });

  it("a second change is refused while one waits", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await send(actor, policy.reference, OLD_DRIVER);
    expect(
      await send(actor, policy.reference, {
        ...OLD_DRIVER,
        driver: { ...OLD_DRIVER.driver, firstName: "Ann" },
      }),
    ).toEqual({ status: "refused", message: ONE_WAITING });
  });

  it("a change that quotes isn't sent", async () => {
    const { actor, policy } = await boughtCarPolicy();
    expect(await send(actor, policy.reference, YOUNGER_DRIVER)).toEqual({
      status: "refused",
      message: CANT_CHANGE_ONLINE,
    });
    expect(await changesOf(policy.id)).toEqual([]);
  });

  it("a change on a policy that refers as it stands isn't sent", async () => {
    const { actor, policy } = await boughtCarPolicy();
    // The main driver is now over refer_age_min: the policy as it stands refers
    await getDb()
      .update(drivers)
      .set({ dateOfBirth: "1940-01-01" })
      .where(and(eq(drivers.quoteItemId, policy.quoteItemId), eq(drivers.isMain, true)));
    expect(await send(actor, policy.reference, YOUNGER_DRIVER)).toEqual({
      status: "refused",
      message: CANT_CHANGE_ONLINE,
    });
  });

  it("another customer can't send one for this policy", async () => {
    const { policy } = await boughtCarPolicy();
    const { actor: other } = await boughtCarPolicy();
    await expect(
      sendMyChangeForReview(
        other,
        {
          input: { reference: policy.reference, change: OLD_DRIVER },
          idempotencyKey: randomUUID(),
        },
        ctx,
        deps,
      ),
    ).rejects.toThrow("NOT_FOUND");
  });
});

describe("the policy page", () => {
  it("shows the change sent for review, then that it went stale", async () => {
    const { actor, policy } = await monthlyPolicy();
    const sent = await send(actor, policy.reference, OLD_DRIVER);
    if (sent.status !== "sent") throw new Error("not sent");
    const page = await getMyPolicy(actor, { reference: policy.reference });
    expect(page.changes.review).toMatchObject({
      id: sent.changeId,
      status: "referred",
      summary: "Add driver: partner",
      confirmBy: null,
      reasonLine: null,
    });

    const priced = await priceMyPolicyChange(
      actor,
      { input: { reference: policy.reference, change: MORE_EXCESS } },
      ctx,
      deps,
    );
    if (!priced.ok || priced.data.status !== "priced") throw new Error("not priced");
    await confirmMyPolicyChange(
      actor,
      { input: { changeId: priced.data.changeId }, idempotencyKey: randomUUID() },
      ctx,
      deps,
    );
    const after = await getMyPolicy(actor, { reference: policy.reference });
    expect(after.changes.review).toMatchObject({ id: sent.changeId, status: "stale" });
  });
});

describe("withdrawing and going stale", () => {
  it("the customer withdraws a waiting change", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const sent = await send(actor, policy.reference, OLD_DRIVER);
    if (sent.status !== "sent") throw new Error("not sent");
    const result = await withdrawMyChange(actor, { input: { changeId: sent.changeId } }, ctx);
    expect(result).toMatchObject({ ok: true, data: { status: "withdrawn" } });
    const [row] = await changesOf(policy.id);
    expect(row).toMatchObject({ status: "withdrawn", failureReason: "customer" });
    // With nothing waiting, it can be sent again
    expect((await send(actor, policy.reference, OLD_DRIVER)).status).toBe("sent");
  });

  it("another customer can't withdraw it", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const { actor: other } = await boughtCarPolicy();
    const sent = await send(actor, policy.reference, OLD_DRIVER);
    if (sent.status !== "sent") throw new Error("not sent");
    await expect(
      withdrawMyChange(other, { input: { changeId: sent.changeId } }, ctx),
    ).rejects.toThrow("NOT_FOUND");
    expect((await changesOf(policy.id))[0]!.status).toBe("referred");
  });

  it("an applied change withdraws the waiting one as stale", async () => {
    const { actor, policy } = await monthlyPolicy();
    const sent = await send(actor, policy.reference, OLD_DRIVER);
    if (sent.status !== "sent") throw new Error("not sent");

    const priced = await priceMyPolicyChange(
      actor,
      { input: { reference: policy.reference, change: MORE_EXCESS } },
      ctx,
      deps,
    );
    if (!priced.ok || priced.data.status !== "priced") throw new Error("not priced");
    const confirmed = await confirmMyPolicyChange(
      actor,
      { input: { changeId: priced.data.changeId }, idempotencyKey: randomUUID() },
      ctx,
      deps,
    );
    expect(confirmed).toMatchObject({ ok: true, data: { status: "applied" } });

    const [waiting] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, sent.changeId));
    expect(waiting).toMatchObject({ status: "withdrawn", failureReason: "stale" });
    const stale = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "policy.change_withdrawn"), eq(auditLog.entityId, policy.id)));
    expect(stale).toHaveLength(1);
  });
});
