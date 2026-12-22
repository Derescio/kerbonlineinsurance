import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import type { ActionCard } from "#/features/kerbie/display";
import type { Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { kerbieActions, policies, policyChanges, rateLimits } from "#/server/db/schema";
import {
  boughtBundle,
  boughtCarPolicy,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";

import type { KerbieActionTool } from "#/features/kerbie/display";
import { proposeKerbieAction, type ProposeDeps } from "./propose";

// Kerbie's action tools on the server (7.5, decisions 2 to 8): checked with the dialogs' rules,
// priced by the engine, and recorded beside the priced change, with the policy untouched.

const NOW = new Date("2026-12-01T10:00:00Z");
const ctx = { headers: new Headers() };
const deps: ProposeDeps = {
  now: NOW,
  postcode: { fetch: async () => new Response(JSON.stringify({ status: 200 }), { status: 200 }) },
  occupations: async () => [
    { key: "teacher", label: "Teacher" },
    { key: "nurse", label: "Nurse" },
  ],
};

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

const propose = (actor: Actor, tool: KerbieActionTool, input: unknown, d: ProposeDeps = deps) =>
  proposeKerbieAction(actor, tool, input, ctx, d);

async function rowsFor(policyId: string) {
  const changes = await getDb()
    .select()
    .from(policyChanges)
    .where(eq(policyChanges.policyId, policyId));
  const actions = await getDb()
    .select()
    .from(kerbieActions)
    .where(eq(kerbieActions.policyId, policyId));
  return { changes, actions };
}

async function versionOf(policyId: string) {
  const [row] = await getDb().select().from(policies).where(eq(policies.id, policyId));
  return row!.version;
}

describe("proposing a change", () => {
  it("writes the priced change and a proposed action, and leaves the policy as it was", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    const out = await propose(actor, "addDriver", ALEX_CARTER);

    expect(out.model).toMatchObject({
      proposed: true,
      summary: `Add Alex Carter as a named driver to ${policy.reference}`,
    });
    const card = out.display as ActionCard;
    expect(card).toMatchObject({
      kind: "action",
      tool: "addDriver",
      state: "waiting",
      title: "Add a named driver",
      reference: policy.reference,
      lines: [
        "Alex Carter",
        "Born 14 Mar 1996",
        "Partner",
        "Full UK licence since 2015",
        "Teacher",
      ],
    });
    expect(card.policyLine).toMatch(new RegExp(`^Car policy ${policy.reference} · `));

    const { changes, actions } = await rowsFor(policy.id);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.status).toBe("priced");
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      id: card.actionId,
      status: "proposed",
      changeId: changes[0]!.id,
      tool: "addDriver",
      kind: "driver_added",
      userId: actor.userId,
      request: null,
    });
    expect(await versionOf(policy.id)).toBe(1);
  });

  it("gives field errors for a driver under 17, then too many attempts on the third", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    const young = { ...ALEX_CARTER, dateOfBirth: "2011-01-01", licenceDate: "2028-06-01" };

    const first = await propose(actor, "addDriver", young);
    expect(first.display).toBeNull();
    expect(first.model).toMatchObject({
      error: "check_details",
      attemptsLeft: 2,
      fields: {
        dateOfBirth:
          "Named drivers must be 17 or over. Ask the customer to check the date of birth.",
      },
    });
    expect(await propose(actor, "addDriver", young)).toMatchObject({
      model: { error: "check_details", attemptsLeft: 1 },
      display: null,
    });
    expect(await propose(actor, "addDriver", young)).toEqual({
      model: {
        error: "too_many_attempts",
        next: "Say you can't make this change in the chat and offer the policy page or contact us.",
      },
      display: null,
    });
    expect(await rowsFor(policy.id)).toEqual({ changes: [], actions: [] });
  });

  it("clears the count when a corrected detail goes through", async () => {
    const { actor } = await boughtCarPolicy({ plan: "monthly" });
    await propose(actor, "addDriver", { ...ALEX_CARTER, dateOfBirth: "2011-01-01" });
    expect((await propose(actor, "addDriver", ALEX_CARTER)).model).toMatchObject({
      proposed: true,
    });
    const left = await getDb()
      .select()
      .from(rateLimits)
      .where(like(rateLimits.key, "kerbie.action_fail:%"));
    expect(left).toEqual([]);
  });

  it("counts towards the change-price limit the dialogs use", async () => {
    const { actor } = await boughtCarPolicy({ plan: "monthly" });
    await propose(actor, "addDriver", ALEX_CARTER);
    const rows = await getDb()
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.key, `policy.change_price:user:${actor.userId}`));
    expect(rows).toHaveLength(1);
  });
});

describe("which policy", () => {
  it("uses a policy bought but not started yet when it's the only one", async () => {
    const { actor } = await boughtCarPolicy({ plan: "monthly" });
    // Cover starts on 20 Nov 2026; the change is asked for before then
    const before = await propose(
      actor,
      "changeAddons",
      { add: ["breakdown_uk"], remove: [] },
      {
        ...deps,
        now: new Date("2026-11-15T10:00:00Z"),
      },
    );
    expect(before.model).not.toMatchObject({
      error: "refused",
      message: expect.stringContaining("no active car policy"),
    });
    expect(before.model).not.toMatchObject({ fields: { policyNumber: expect.any(String) } });
  });

  it("treats another customer's policy number as not theirs, and writes nothing", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    const other = await boughtCarPolicy({ plan: "monthly" });
    const out = await propose(actor, "addDriver", {
      ...ALEX_CARTER,
      policyNumber: other.policy.reference,
    });
    expect(out).toEqual({
      model: {
        error: "check_details",
        attemptsLeft: 2,
        fields: { policyNumber: `Their car policies are ${policy.reference}. Ask which one.` },
      },
      display: null,
    });
    expect(await rowsFor(other.policy.id)).toEqual({ changes: [], actions: [] });
  });

  it("sends a home policy to the policy page", async () => {
    const { actor, home } = await boughtBundle();
    expect(
      (await propose(actor, "changeAddons", { policyNumber: home.reference, add: [], remove: [] }))
        .model,
    ).toEqual({
      error: "refused",
      message: "Kerbie can only change car policies. Point to the policy page.",
      next: "Explain briefly and offer the policy page or contact us.",
    });
  });
});

describe("each change", () => {
  it("refuses to remove the main driver and writes nothing", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    const out = await propose(actor, "removeDriver", { firstName: "Alex", lastName: "Morgan" });
    expect(out.model).toMatchObject({
      error: "refused",
      message: "The main driver can't be removed. Point to the policy page or contact us.",
    });
    expect(await rowsFor(policy.id)).toEqual({ changes: [], actions: [] });
  });

  it("removes a named driver by name", async () => {
    const { actor } = await boughtCarPolicy({ plan: "monthly" });
    const out = await propose(actor, "removeDriver", { firstName: "jamie", lastName: "morgan" });
    expect(out.display).toMatchObject({ title: "Remove a named driver", lines: ["Jamie Morgan"] });
  });

  it("adds breakdown cover keeping the cover level and excess", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    const out = await propose(actor, "changeAddons", { add: ["breakdown_uk"], remove: [] });
    expect(out.display).toMatchObject({ lines: ["Add breakdown cover"] });
    const { changes } = await rowsFor(policy.id);
    expect(changes[0]!.request).toEqual({
      kind: "cover",
      coverLevel: policy.coverLevel,
      addons: ["breakdown_uk"],
      voluntaryExcessPence: policy.voluntaryExcessPence,
    });
  });

  it("needs a payment for an annual payer's top-up", async () => {
    const { actor } = await boughtCarPolicy({ plan: "annual" });
    const out = await propose(actor, "changeAddons", { add: ["breakdown_uk"], remove: [] });
    const card = out.display as ActionCard;
    expect(card.state).toBe("needs_payment");
    expect(card.amountPence).toBeGreaterThan(0);
  });

  it("asks again for a postcode postcodes.io doesn't know, and is unavailable when it's down", async () => {
    const { actor } = await boughtCarPolicy({ plan: "monthly" });
    const address = {
      postcode: "ZZ1 1ZZ",
      addressLine1: "14 Elm Grove",
      town: "London",
      overnightLocation: "driveway",
    };
    const missing = await propose(actor, "changeAddress", address, {
      ...deps,
      postcode: { fetch: async () => new Response("{}", { status: 404 }) },
    });
    expect(missing.model).toMatchObject({
      error: "check_details",
      fields: { postcode: "Enter a full UK postcode, like N16 7HB. Ask the customer for it." },
    });
    const down = await propose(actor, "changeAddress", address, {
      ...deps,
      postcode: { fetch: async () => new Response("", { status: 503 }) },
    });
    expect(down.model).toMatchObject({ error: "unavailable" });
  });

  it("records a referred change for review with its request and no change yet", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    const out = await propose(actor, "addDriver", {
      ...ALEX_CARTER,
      dateOfBirth: "1940-01-01",
      licenceDate: "1960-01-01",
    });
    expect(out.model).toMatchObject({ proposed: true, needsReview: true });
    expect((out.display as ActionCard).state).toBe("review");
    const { actions } = await rowsFor(policy.id);
    expect(actions[0]).toMatchObject({ changeId: null, status: "proposed" });
    expect(actions[0]!.request).toMatchObject({ kind: "driver_added" });
  });
});
