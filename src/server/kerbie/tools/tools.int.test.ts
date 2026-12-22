import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { resolveActor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makePolicy, makeReview } from "#/test/factories";

import { toolsFor } from "./index";

// The tools against the real database (7.4, decision 2; phase.md "Authorised data only"): each
// returns the signed-in customer's own rows and nobody else's, and reviews are published only.

afterAll(closeDb);
beforeEach(truncateAll);

async function customer(name: string) {
  const row = await makeCustomer({ firstName: name, lastName: "Carter" });
  const actor = (await resolveActor(getDb(), row.userId))!;
  const policy = await makePolicy({ customerId: row.id, endsOn: "2099-12-31" });
  const claim = await makeClaim({ customerId: row.id, policyId: policy.id });
  return { actor, customerId: row.id, policy, claim };
}

const run = async (actor: Parameters<typeof toolsFor>[0], name: string, input: unknown = {}) =>
  JSON.stringify(
    await toolsFor(actor)[name]!.execute!(input, { toolCallId: "t1", messages: [] } as never),
  );

describe("Kerbie's tools on the database", () => {
  it("each tool returns only the signed-in customer's rows", async () => {
    const a = await customer("Ann");
    const b = await customer("Bea");
    for (const name of ["getMyPolicies", "getMyDocuments", "getMyClaims"]) {
      const out = await run(a.actor, name);
      expect(out, name).toContain(a.policy.reference);
      expect(out, name).not.toContain(b.policy.reference);
      expect(out, name).not.toContain(b.claim.reference);
    }
    expect(await run(a.actor, "getMyClaims")).toContain(a.claim.reference);
  });

  it("getReviewSummary sees published reviews only", async () => {
    const a = await customer("Ann");
    await makeReview({
      policyId: a.policy.id,
      customerId: a.customerId,
      rating: 5,
      status: "published",
      publishedAt: new Date(),
      body: "Shown to everyone.",
    });
    const b = await customer("Bea");
    await makeReview({
      policyId: b.policy.id,
      customerId: b.customerId,
      rating: 5,
      status: "pending",
      body: "Still waiting for a check.",
    });
    const out = await run(null, "getReviewSummary");
    expect(out).toContain("Shown to everyone.");
    expect(out).not.toContain("Still waiting for a check.");
    expect(JSON.parse(out).model.count).toBe(1);
  });
});
