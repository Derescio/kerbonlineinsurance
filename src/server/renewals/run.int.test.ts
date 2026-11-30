import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import type { Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import {
  auditLog,
  customers,
  jobs,
  policies,
  quoteItemOptions,
  quoteItems,
  quotes,
  users,
} from "#/server/db/schema";
import {
  confirmMyPolicyChange,
  keepMyPolicy,
  priceMyPolicyChange,
} from "#/server/policy-changes/writes";
import { boughtCarPolicy, resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { fakeStripe } from "#/test/stripe-fake";

import { runRenewals } from "./run";

// The policies.renewals daily job (6.3e, decision 13), and the changes and cancellations made in
// the renewal window (decision 14). The bought policies run 2026-11-20 to 2027-11-19: offered from
// 2027-10-21, charged from 2027-11-17, expired at the London midnight starting 2027-11-20.

const day = (iso: string) => new Date(`${iso}T03:00:00Z`);
const stripe = fakeStripe();
const jobDeps = { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true, stripe };
const run = (iso: string) => runRenewals(getDb(), day(iso), jobDeps);
const ctx = { headers: new Headers() };

async function bought(stripeCustomerId: string | null = "cus_maya") {
  const result = await boughtCarPolicy();
  await getDb()
    .update(customers)
    .set({ stripeCustomerId })
    .where(eq(customers.id, result.policy.customerId));
  return result;
}

const presetCard = (customer = "cus_maya", id = "pm_maya") =>
  stripe.set("paymentMethods.list", id, { customer, card: { brand: "visa", last4: "4242" } });

const renewalsOf = (policyId: string) =>
  getDb().select().from(policies).where(eq(policies.renewalOfPolicyId, policyId));

async function renewalQuote(policyId: string) {
  const [row] = await getDb()
    .select({ quote: quotes, item: quoteItems })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(eq(quoteItems.renewalOfPolicyId, policyId));
  return row ?? null;
}

const templates = async () =>
  (await getDb().select().from(jobs).where(eq(jobs.type, "email.send"))).map(
    (j) => (j.payload as { template: string }).template,
  );

async function change(actor: Actor, reference: string, request: PolicyChangeRequest, now: Date) {
  const deps = { now, stripe, jobs: jobDeps };
  const priced = await priceMyPolicyChange(
    actor,
    { input: { reference, change: request } },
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
  if (!confirmed.ok) throw new Error(confirmed.error.message);
  return priced.data.changeId;
}

beforeAll(async () => {
  await setUpPolicyWorld();
  vi.stubEnv("VERCEL_TARGET_ENV", "");
});
beforeEach(async () => {
  await resetPolicyWorld();
  stripe.reset();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await closeDb();
});

describe("runRenewals", () => {
  it("never offers a synthetic customer's policy (6.3e, after the first E2E)", async () => {
    const { actor, policy } = await bought();
    await getDb().update(users).set({ isSynthetic: true }).where(eq(users.id, actor.userId));
    expect(await run("2027-10-21")).toMatchObject({ offered: 0 });
    expect(await renewalQuote(policy.id)).toBeNull();
  });

  it("an asOf test run touches only the policy it names", async () => {
    const tested = await bought("cus_a");
    const other = await bought("cus_b");
    const scoped = await runRenewals(getDb(), day("2027-10-21"), jobDeps, {
      policy: tested.policy.reference,
    });
    expect(scoped).toMatchObject({ offered: 1 });
    expect(await renewalQuote(tested.policy.id)).not.toBeNull();
    expect(await renewalQuote(other.policy.id)).toBeNull();
  });

  it("offers 30 days out, charges on the payment day, and the new year follows the old", async () => {
    const { policy } = await bought();
    presetCard();

    expect(await run("2027-10-20")).toMatchObject({ offered: 0 });
    expect(await run("2027-10-21")).toMatchObject({ offered: 1, renewed: 0 });
    expect(await run("2027-11-16")).toMatchObject({ offered: 0, renewed: 0 });
    expect(await run("2027-11-17")).toMatchObject({ renewed: 1, failed: 0 });
    expect(await run("2027-11-18")).toMatchObject({ renewed: 0 });

    const [renewed] = await renewalsOf(policy.id);
    expect(renewed).toMatchObject({ startsOn: "2027-11-20", status: "active" });
    expect(
      (await getDb().select().from(policies).where(eq(policies.id, policy.id)))[0]!.status,
    ).toBe("active");
    expect(stripe.calls["paymentIntents.create"]).toHaveLength(1);
  });

  it("never charges on the day the offer is made, so the customer can see it first (final review)", async () => {
    const { policy } = await bought();
    presetCard();
    // The job didn't run until the payment day itself
    expect(await run("2027-11-17")).toMatchObject({ offered: 1, renewed: 0 });
    expect(stripe.calls["paymentIntents.create"]).toBeUndefined();
    expect(await run("2027-11-18")).toMatchObject({ renewed: 1 });
    expect(await renewalsOf(policy.id)).toHaveLength(1);
  });

  it("an opted-out policy is offered, never charged, and its renewal ends with it", async () => {
    const { policy } = await bought();
    presetCard();
    await getDb().update(policies).set({ autoRenew: false }).where(eq(policies.id, policy.id));

    await run("2027-10-21");
    await run("2027-11-17");
    expect(stripe.calls["paymentIntents.create"]).toBeUndefined();
    expect(await run("2027-11-20")).toMatchObject({ expired: 1 });
    expect((await renewalQuote(policy.id))!.quote.status).toBe("expired");
    const [lapsed] = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "policy.renewal_lapsed"), eq(auditLog.entityId, policy.id)));
    expect(lapsed!.changes).toEqual({ why: "opted_out" });
    expect(await renewalsOf(policy.id)).toHaveLength(0);
  });

  it("with no card, asks the customer to pay once, then expires it unpaid", async () => {
    const { policy } = await bought(null);
    await run("2027-10-21");
    expect(await run("2027-11-17")).toMatchObject({ needsPayment: 1 });
    expect(await run("2027-11-18")).toMatchObject({ needsPayment: 0 });
    expect((await templates()).filter((t) => t === "renewal_payment_needed")).toHaveLength(1);
    expect(await run("2027-11-20")).toMatchObject({ expired: 1 });
    const [lapsed] = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "policy.renewal_lapsed"), eq(auditLog.entityId, policy.id)));
    expect(lapsed!.changes).toEqual({ why: "unpaid" });
  });

  it("one renewal's failure doesn't stop the next", async () => {
    const a = await bought("cus_a");
    const b = await bought("cus_b");
    presetCard("cus_a", "pm_a");
    presetCard("cus_b", "pm_b");
    await run("2027-10-21");
    stripe.failOnce("paymentIntents.create", new Error("Stripe is down"));
    expect(await run("2027-11-17")).toMatchObject({ renewed: 1, failed: 1 });
    const renewed = [...(await renewalsOf(a.policy.id)), ...(await renewalsOf(b.policy.id))];
    expect(renewed).toHaveLength(1);
  });
});

describe("changes in the renewal window (decision 14)", () => {
  it("a change applied after the offer re-prices the renewal", async () => {
    const { actor, policy } = await bought();
    await run("2027-10-21");
    const selected = async () => {
      const { item } = (await renewalQuote(policy.id))!;
      const [option] = await getDb()
        .select()
        .from(quoteItemOptions)
        .where(eq(quoteItemOptions.id, item.selectedOptionId!));
      return option!.coverLevel;
    };
    expect(await selected()).toBe("comprehensive");
    // The purchase's payment, which the cheaper cover is refunded from
    stripe.set("paymentIntents.retrieve", `pi_${policy.quoteId}`, {
      amount: 100_000,
      latest_charge: { amount_refunded: 0 },
    });

    await change(
      actor,
      policy.reference,
      { kind: "cover", coverLevel: "essential", addons: [], voluntaryExcessPence: 0 },
      day("2027-10-22"),
    );

    expect(await selected()).toBe("essential");
  });

  it("scheduling a cancellation drops the renewal; keeping the policy lets the next run offer it again", async () => {
    const { actor, policy } = await bought();
    await run("2027-10-21");
    const changeId = await change(
      actor,
      policy.reference,
      { kind: "cancellation", reason: "other", endsOn: "2027-11-01" },
      day("2027-10-22"),
    );
    expect(await renewalQuote(policy.id)).toBeNull();
    expect(await run("2027-10-23")).toMatchObject({ offered: 0 });

    const kept = await keepMyPolicy(
      actor,
      { input: { changeId }, idempotencyKey: randomUUID() },
      ctx,
      { now: day("2027-10-23"), jobs: jobDeps },
    );
    expect(kept.ok).toBe(true);
    expect(await run("2027-10-24")).toMatchObject({ offered: 1 });
  });
});
