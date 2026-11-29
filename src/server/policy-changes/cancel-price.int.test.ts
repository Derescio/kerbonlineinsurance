import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  CANT_CHANGE_ONLINE,
  CHANGE_WAITING,
  OWED_BEFORE_CANCEL,
} from "#/features/policy-changes/copy";
import { daysBetween } from "#/features/policy-changes/money";
import type { Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { payments, policies, policyChanges, quotes } from "#/server/db/schema";
import {
  BOUGHT_AT,
  boughtBundle,
  boughtCarPolicy,
  boughtHomePolicy,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { fakeStripe } from "#/test/stripe-fake";

import { completeTopUp } from "./settle";
import { confirmMyPolicyChange, priceMyPolicyChange } from "./writes";

// Pricing a cancellation (6.3d, decisions 2 to 4, 8 and 14). Bought on 11 Nov 2026, cover from
// 20 Nov 2026 to 19 Nov 2027; cooling-off runs to the end of 25 Nov 2026.

const IN_COOLING_OFF = new Date("2026-11-20T10:00:00Z");
const LATER = new Date("2027-02-20T10:00:00Z");
const ctx = { headers: new Headers() };

beforeAll(() => setUpPolicyWorld());
beforeEach(resetPolicyWorld);
afterAll(closeDb);

/** The purchase as it happened on BOUGHT_AT: created_at is the database's clock otherwise */
async function boughtOn(policyIds: string[]) {
  for (const id of policyIds) {
    await getDb().update(policies).set({ createdAt: BOUGHT_AT }).where(eq(policies.id, id));
  }
}

async function price(actor: Actor, reference: string, change: unknown, now: Date) {
  const deps = {
    now,
    stripe: fakeStripe(),
    jobs: { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true },
  };
  const result = await priceMyPolicyChange(actor, { input: { reference, change } }, ctx, deps);
  if (!result.ok) throw new Error(`price refused: ${result.error.message}`);
  return result.data;
}

const cancel = (endsOn: string) => ({ kind: "cancellation", reason: "other", endsOn });

async function paidOn(quoteId: string) {
  const rows = await getDb()
    .select({ amountPence: payments.amountPence })
    .from(payments)
    .where(and(eq(payments.quoteId, quoteId), eq(payments.status, "succeeded")));
  return rows.reduce((sum, r) => sum + r.amountPence, 0);
}

describe("pricing a cancellation", () => {
  it("an annual car in cooling-off prices a full refund, ending today", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await boughtOn([policy.id]);
    const result = await price(actor, policy.reference, cancel("2027-01-31"), IN_COOLING_OFF);
    expect(result).toMatchObject({
      status: "priced",
      settlement: "refund",
      amountPence: await paidOn(policy.quoteId),
      priceLine:
        "You're in your 14-day cooling-off period, so we'll refund everything you've paid.",
      cancellation: { coolingOff: true, endsOn: "2026-11-20", endDays: null },
    });
    if (result.status !== "priced") return;
    const [row] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, result.changeId));
    expect(row).toMatchObject({
      kind: "cancellation",
      status: "priced",
      settlement: "refund",
      oldAnnualPence: policy.annualPremiumPence,
      newAnnualPence: policy.annualPremiumPence,
      request: { kind: "cancellation", reason: "other", endsOn: "2026-11-20" },
    });
  });

  it("an annual home after cooling-off prices the unused days for the day asked", async () => {
    const { actor, policy } = await boughtHomePolicy();
    await boughtOn([policy.id]);
    const result = await price(actor, policy.reference, cancel("2027-05-19"), LATER);
    expect(result).toMatchObject({
      status: "priced",
      settlement: "refund",
      priceLine: "For the 184 days after your cover ends.",
      cancellation: { coolingOff: false, endsOn: "2027-05-19", unusedDays: 184 },
    });
    if (result.status !== "priced") return;
    const [row] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, result.changeId));
    // The policy's own year with IPT, which for a home alone is its quote's total
    const [quote] = await getDb().select().from(quotes).where(eq(quotes.id, policy.quoteId));
    expect(row!.priceAfterPence).toBe(quote!.totalPence);
    const termDays = daysBetween("2026-11-20", "2027-11-19") + 1;
    expect(result.amountPence).toBe(Math.round((row!.priceAfterPence * 184) / termDays));
  });

  it("a monthly car offers its month ends and refunds 0", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await boughtOn([policy.id]);
    const result = await price(actor, policy.reference, cancel("2027-03-10"), LATER);
    expect(result).toMatchObject({
      status: "priced",
      settlement: "none",
      amountPence: 0,
      priceLine: "You pay monthly, so your last payment on 11 Feb covers you until 10 Mar.",
      cancellation: {
        coolingOff: false,
        endsOn: "2027-03-10",
        refundPence: 0,
        endDays: [
          "2027-03-10",
          "2027-04-10",
          "2027-05-10",
          "2027-06-10",
          "2027-07-10",
          "2027-08-10",
          "2027-09-10",
          "2027-10-10",
          "2027-11-19",
        ],
      },
    });
    expect(await price(actor, policy.reference, cancel("2027-03-15"), LATER)).toEqual({
      status: "refused",
      message: CANT_CHANGE_ONLINE,
    });
  });

  it("a bundled home's cooling-off refund is its share of the shared payment", async () => {
    const { actor, car, home } = await boughtBundle("annual");
    await boughtOn([home.id]);
    const result = await price(actor, home.reference, cancel("2026-11-20"), IN_COOLING_OFF);
    expect(result.status).toBe("priced");
    if (result.status !== "priced") return;
    const [row] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, result.changeId));
    const paid = await paidOn(home.quoteId);
    // Split by the premiums it was paid at: each policy's version 1
    expect(result.amountPence).toBe(
      Math.round(
        (paid * home.annualPremiumPence) / (home.annualPremiumPence + car.annualPremiumPence),
      ),
    );
    expect(row!.priceAfterPence).toBeGreaterThan(0);
    expect(result.amountPence).toBeLessThan(paid);
    expect(result.amountPence).toBeGreaterThan(0);
  });

  it("a bundled home upgraded since: its share at the price it was bought at, plus the top-up, never the new price twice", async () => {
    const { actor, car, home } = await boughtBundle("annual");
    await boughtOn([home.id]);
    const stripe = fakeStripe();
    const upgradeAt = new Date("2026-11-18T10:00:00Z");
    const deps = {
      now: upgradeAt,
      stripe,
      jobs: { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true },
    };
    const upgrade = await priceMyPolicyChange(
      actor,
      {
        input: {
          reference: home.reference,
          change: { kind: "cover", coverLevel: "plus", addons: [], voluntaryExcessPence: 0 },
        },
      },
      ctx,
      deps,
    );
    if (!upgrade.ok || upgrade.data.status !== "priced") throw new Error("not priced");
    const { changeId, amountPence: topUp } = upgrade.data;
    expect(upgrade.data.settlement).toBe("charge");
    const confirmed = await confirmMyPolicyChange(
      actor,
      { input: { changeId }, idempotencyKey: randomUUID() },
      ctx,
      deps,
    );
    expect(confirmed.ok && confirmed.data.status).toBe("pay");
    const [waiting] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, changeId));
    stripe.set("checkout.sessions.retrieve", waiting!.stripeSessionId!, {
      payment_status: "paid",
      amount_total: topUp,
      payment_intent: "pi_topup",
    });
    await completeTopUp(waiting!.stripeSessionId!, deps);
    expect(
      (await getDb().select().from(policyChanges).where(eq(policyChanges.id, changeId)))[0]!.status,
    ).toBe("applied");

    const result = await price(actor, home.reference, cancel("2026-11-20"), IN_COOLING_OFF);
    if (result.status !== "priced") throw new Error("not priced");
    const paid = await paidOn(home.quoteId);
    const share = Math.round(
      (paid * home.annualPremiumPence) / (home.annualPremiumPence + car.annualPremiumPence),
    );
    expect(result.amountPence).toBe(share + topUp);
  });

  it("a monthly policy with an owed instalment is refused with the Manage payments copy, a voided one isn't", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await boughtOn([policy.id]);
    const second = and(eq(payments.quoteId, policy.quoteId), eq(payments.instalmentNumber, 2));
    await getDb().update(payments).set({ status: "failed" }).where(second);
    expect(await price(actor, policy.reference, cancel("2027-03-10"), LATER)).toEqual({
      status: "refused",
      message: OWED_BEFORE_CANCEL,
    });
    await getDb().update(payments).set({ voidedAt: LATER }).where(second);
    expect((await price(actor, policy.reference, cancel("2027-03-10"), LATER)).status).toBe(
      "priced",
    );
  });

  it("a cancellation is refused while a top-up is awaiting payment", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await boughtOn([policy.id]);
    await getDb()
      .insert(policyChanges)
      .values(changeRow(policy, { kind: "cover", status: "awaiting_payment" }));
    expect(await price(actor, policy.reference, cancel("2027-05-19"), LATER)).toEqual({
      status: "refused",
      message: CHANGE_WAITING,
    });
  });

  it("while a cancellation is scheduled, every other change is refused", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await boughtOn([policy.id]);
    await getDb()
      .insert(policyChanges)
      .values(
        changeRow(policy, {
          kind: "cancellation",
          status: "scheduled",
          request: { kind: "cancellation", reason: "other", endsOn: "2027-05-19" },
        }),
      );
    const refused = { status: "refused", message: CANT_CHANGE_ONLINE };
    expect(
      await price(
        actor,
        policy.reference,
        { kind: "cover", coverLevel: "plus", addons: [], voluntaryExcessPence: 0 },
        LATER,
      ),
    ).toEqual(refused);
    expect(await price(actor, policy.reference, cancel("2027-06-19"), LATER)).toEqual(refused);
  });
});

function changeRow(
  policy: typeof policies.$inferSelect,
  over: Partial<typeof policyChanges.$inferInsert> & {
    kind: (typeof policyChanges.$inferInsert)["kind"];
  },
): typeof policyChanges.$inferInsert {
  return {
    policyId: policy.id,
    customerId: policy.customerId,
    request: {},
    fromVersion: policy.version,
    oldAnnualPence: policy.annualPremiumPence,
    newAnnualPence: policy.annualPremiumPence,
    priceBeforePence: 0,
    priceAfterPence: 0,
    outcome: "quoted",
    settlement: "none",
    amountPence: 0,
    status: "priced",
    ...over,
  };
}
