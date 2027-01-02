import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { asc, eq, inArray } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { Actor } from "#/server/auth/actor";
import { AuthzError, type AuthzCode } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { parseKeys } from "#/server/audit/chain";
import { verifyAuditChain } from "#/server/audit/verify";
import {
  auditLog,
  claimEvents,
  claims,
  files,
  notifications,
  quoteItems,
  reviews,
  underwritingDecisions,
} from "#/server/db/schema";
import { setTurnstileVerifier } from "#/server/security/turnstile";
import { env } from "#/test/auth";
import { AuditConfigError } from "#/server/env";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { CATALOGUE_SOURCES } from "#/server/reference/catalogue/index";
import { RATING_SOURCES } from "#/server/reference/rating/index";
import { getOwnerDb, REFERENCE_TABLES, truncateAll, truncateExcept } from "#/test/db";
import { makeQuote } from "#/test/factories";
import { makePurchase } from "#/test/purchase";
import { buildWorld, type World } from "#/test/world";

import type { DataRead, DataWrite } from "./define";
import * as claimDrafts from "./claim-drafts";
import * as data from "./index";
import { clearReferenceCaches, getActiveRatingTables, upsertReferenceData } from "./reference";

// The permission suite (4.5): every protected read is declared with its access, and this file
// attacks each one as eight kinds of user. Adding a read means adding one row to `cases`; the
// completeness test fails until you do.

// oxlint-disable-next-line typescript/no-explicit-any
type AnyRead = DataRead<any, unknown>;

interface Case {
  read: AnyRead;
  input: (world: World) => unknown;
  /** Whose records the input points at, for the conflict-of-interest tests */
  owner: "A" | "admin" | null;
}

// A bought quote of customer A's, with a real rating version so its credit charge loads (5.6)
let purchaseA: { quoteId: string };

const cases: Case[] = [
  { read: data.listMyPolicies, input: () => ({}), owner: null },
  { read: data.getMyNextPayment, input: () => ({}), owner: null },
  {
    read: data.getMyPolicy,
    input: (w) => ({ reference: w.records.policyA.reference }),
    owner: "A",
  },
  { read: data.listMyQuotes, input: () => ({}), owner: null },
  { read: data.getMyCustomerName, input: () => ({}), owner: null },
  { read: data.getMultiPolicyOffer, input: () => ({ product: "home" }), owner: null },
  { read: data.getMyAddProducts, input: () => ({}), owner: null },
  { read: data.getMyPersonalDetails, input: () => ({}), owner: null },
  { read: data.getMyRecentActivity, input: () => ({}), owner: null },
  { read: data.getQuoteForPayment, input: () => ({ quoteId: purchaseA.quoteId }), owner: "A" },
  { read: data.getPurchase, input: () => ({ quoteId: purchaseA.quoteId }), owner: "A" },
  { read: data.listMyClaims, input: () => ({}), owner: null },
  { read: data.getMyClaim, input: (w) => ({ claimId: w.records.claimA.id }), owner: "A" },
  { read: data.getMyClaimsCentre, input: () => ({}), owner: null },
  {
    read: data.getMyClaimDraft,
    input: (w) => ({ reference: w.records.claimA.reference }),
    owner: "A",
  },
  {
    read: data.getMySubmittedClaim,
    input: (w) => ({ reference: w.records.claimA.reference }),
    owner: "A",
  },
  {
    read: data.getMyClaimPage,
    input: (w) => ({ reference: w.records.claimA.reference }),
    owner: "A",
  },
  { read: data.getMyOpenClaimsSummary, input: () => ({}), owner: null },
  // Kerbie's getMyClaims (7.4): the signed-in customer's own sent claims
  { read: data.listMyClaimsForKerbie, input: () => ({}), owner: null },
  {
    read: data.getMyReviewPage,
    input: (w) => ({ reference: w.records.policyA.reference }),
    owner: "A",
  },
  { read: data.getMyReviewPrompt, input: () => ({}), owner: null },
  { read: data.listMyNotifications, input: () => ({}), owner: null },
  { read: data.countMyUnread, input: () => ({}), owner: null },
  { read: data.staffListClaims, input: () => ({ owner: "all", status: "open" }), owner: null },
  { read: data.staffClaimCounts, input: () => ({}), owner: null },
  {
    read: data.staffGetClaim,
    input: (w) => ({ reference: w.records.claimA.reference }),
    owner: "A",
  },
  { read: data.staffAssignableHandlers, input: () => ({}), owner: null },
  { read: data.staffListReferrals, input: () => ({}), owner: null },
  { read: data.staffReferralCount, input: () => ({}), owner: null },
  {
    read: data.staffGetReferral,
    input: (w) => ({ reference: w.records.referralA.quote.reference, product: "car" }),
    owner: "A",
  },
  {
    read: data.staffPreviewReferral,
    input: (w) => ({ quoteItemId: w.records.referralA.item.id, loadingPercent: 0 }),
    owner: "A",
  },
  { read: data.staffListQueue, input: () => ({}), owner: null },
  {
    read: data.staffGetChangeReferral,
    input: (w) => ({ id: w.records.changeReferralA.change.id }),
    owner: "A",
  },
  {
    read: data.staffPreviewChangeReferral,
    input: (w) => ({ changeId: w.records.changeReferralA.change.id, loadingPercent: 0 }),
    owner: "A",
  },
  { read: data.listMyClaimFiles, input: (w) => ({ claimId: w.records.claimA.id }), owner: "A" },
  { read: data.getMyFileUrl, input: (w) => ({ fileId: w.records.fileA.id }), owner: "A" },
  {
    read: data.staffListClaimFiles,
    input: (w) => ({ reference: w.records.claimA.reference }),
    owner: "A",
  },
  { read: data.staffGetFileUrl, input: (w) => ({ fileId: w.records.fileA.id }), owner: "A" },
  { read: data.staffListReviews, input: () => ({ status: "pending" }), owner: null },
  { read: data.staffReviewCounts, input: () => ({}), owner: null },
  {
    read: data.staffGetReviewPhotoUrl,
    input: (w) => ({ fileId: w.records.reviewPhotoA.id }),
    owner: "A",
  },
  { read: data.getStaffConsole, input: () => ({}), owner: null },
  { read: data.staffListImports, input: () => ({}), owner: null },
  {
    read: data.staffGetImportUpload,
    input: (w) => ({ uploadId: w.records.importBatch.uploadId }),
    owner: null,
  },
  { read: data.staffImportsReadyFor, input: () => ({ period: "2026-11" }), owner: null },
  {
    read: data.staffImportFileUrl,
    input: (w) => ({ fileId: w.records.importFileId }),
    owner: null,
  },
  { read: data.staffImportTemplate, input: () => ({ dataset: "email_campaigns" }), owner: null },
  { read: data.staffListMembers, input: () => ({ status: "active" }), owner: null },
  { read: data.auditList, input: () => ({ filters: {} }), owner: null },
  { read: data.auditStaffPeople, input: () => ({}), owner: null },
  { read: data.auditFindPerson, input: () => ({ email: "nobody@example.com" }), owner: null },
  { read: data.auditPersonLabel, input: (w) => ({ userId: w.handler!.userId }), owner: null },
  { read: data.auditLastCheck, input: () => ({}), owner: null },
  {
    read: data.staffOpenClaimCount,
    input: (w) => ({ userId: w.handler!.userId }),
    owner: null,
  },
];

const actorNames = [
  "guest",
  "customerA",
  "customerB",
  "handler",
  "admin",
  "deactivatedHandler",
  "adminCustomer",
  "rolelessStaff",
  "handlerNoCustomer",
] as const;

let world: World;
beforeAll(async () => {
  // The rating versions are loaded once; each test clears only what it writes
  await truncateAll();
  clearReferenceCaches();
  await upsertReferenceData(getOwnerDb(), {
    rating: structuredClone(RATING_SOURCES),
    catalogue: structuredClone(CATALOGUE_SOURCES),
  });
});
beforeEach(async () => {
  // The file reads sign links (4.10); the fake store signs them without R2
  setObjectStore(new MemoryObjectStore());
  await truncateExcept(REFERENCE_TABLES);
  world = await buildWorld();
  // The factories' quotes carry bare rating versions; listMyQuotes loads each quote's own, so
  // they are re-pointed at the real car version
  const ratingVersionId = (await getActiveRatingTables("car")).id;
  await getDb().update(quoteItems).set({ ratingVersionId });
  const { quote } = await makePurchase({
    customerId: world.customerA!.customerId!,
    ratingVersionId,
  });
  purchaseA = { quoteId: quote.id };
});
afterAll(closeDb);
afterEach(() => {
  setObjectStore(null);
  vi.unstubAllEnvs();
});

/** The AuthzError code a call fails with, or null if it didn't throw one */
async function codeOf(call: () => Promise<unknown>): Promise<AuthzCode | null> {
  try {
    await call();
    return null;
  } catch (error) {
    if (error instanceof AuthzError) return error.code;
    throw error;
  }
}

describe("access from the map", () => {
  const rows = cases.flatMap(({ read, input, owner }, index) =>
    actorNames.map((actorName) => ({
      name: `case ${index} as ${actorName}`,
      read,
      input,
      actorName,
      owner,
    })),
  );

  it.each(rows)("$name", async ({ read, input, actorName, owner }) => {
    const actor: Actor | null = world[actorName];
    const code = await codeOf(() => read(actor, input(world)));

    if (actor === null) {
      expect(code).toBe("UNAUTHENTICATED");
    } else if (read.access === "signed_in") {
      expect(code).not.toBe("UNAUTHENTICATED");
      expect(code).not.toBe("FORBIDDEN");
      // A record read of A's is A's alone: everyone else, staff included, gets NOT_FOUND
      if (owner === "A") expect(code).toBe(actorName === "customerA" ? null : "NOT_FOUND");
    } else if (actor.staff?.permissions.has(read.access)) {
      // Allowed staff (admin too) read A's record unless it is their own, which none of them is
      if (owner === "A") expect(actor.customerId).not.toBe(world.customerA?.customerId);
      expect(code).toBeNull();
    } else {
      expect(code).toBe("FORBIDDEN");
    }
  });
});

describe("customer reads", () => {
  it("hides someone else's policy and claim as not found", async () => {
    const { customerB, records } = world;
    expect(
      await codeOf(() => data.getMyPolicy(customerB, { reference: records.policyA.reference })),
    ).toBe("NOT_FOUND");
    expect(await codeOf(() => data.getMyClaim(customerB, { claimId: records.claimA.id }))).toBe(
      "NOT_FOUND",
    );
  });

  it("lists none of someone else's records", async () => {
    const { customerB, records } = world;
    const policies = await data.listMyPolicies(customerB, {});
    const claims = await data.listMyClaims(customerB, {});
    expect(policies.map((p) => p.id)).toEqual([records.policyB.id]);
    expect(claims.map((c) => c.id)).toEqual([records.claimB.id]);
  });

  it("gives a customer their own policy with its claims", async () => {
    const { customerA, records } = world;
    const policy = await data.getMyPolicy(customerA, { reference: records.policyA.reference });
    expect(policy.id).toBe(records.policyA.id);
    expect(policy.claims.map((c) => c.id).sort()).toEqual(
      [records.claimA.id, records.draftClaimA.id].sort(),
    );
    expect(policy).not.toHaveProperty("customerId");
    expect(policy).not.toHaveProperty("quoteId");
  });

  it("lists a customer's own claims, drafts included", async () => {
    const ids = (await data.listMyClaims(world.customerA, {})).map((c) => c.id);
    expect(ids).toContain(world.records.draftClaimA.id);
    expect(ids).toContain(world.records.claimA.id);
  });

  it("gives staff with no customer row an empty list and no claim", async () => {
    const { handlerNoCustomer, records } = world;
    expect(await data.listMyPolicies(handlerNoCustomer, {})).toEqual([]);
    expect(await data.listMyClaims(handlerNoCustomer, {})).toEqual([]);
    expect(
      await codeOf(() => data.getMyClaim(handlerNoCustomer, { claimId: records.claimA.id })),
    ).toBe("NOT_FOUND");
  });

  it("keeps internal notes off the customer's claim", async () => {
    const claim = await data.getMyClaim(world.customerA, { claimId: world.records.claimA.id });
    expect(claim.events.map((e) => e.type)).toEqual(["submitted"]);
    expect(JSON.stringify(claim)).not.toContain("Staff only");
    expect(claim).not.toHaveProperty("customerId");
    expect(claim).not.toHaveProperty("assignedHandlerId");
  });

  it.each(["", "not-a-uuid", "'; drop table claims;--", randomUUID()])(
    "treats the id %j as not found",
    async (id) => {
      const { customerA } = world;
      expect(await codeOf(() => data.getMyClaim(customerA, { claimId: id }))).toBe("NOT_FOUND");
    },
  );

  it.each(["", "KRB-12345", "krb-123456", "'; drop table policies;--", "KRB-000000"])(
    "treats the policy reference %j as not found",
    async (reference) => {
      expect(await codeOf(() => data.getMyPolicy(world.customerA, { reference }))).toBe(
        "NOT_FOUND",
      );
    },
  );
});

describe("staff reads", () => {
  it("shows a handler the internal events on a claim", async () => {
    const claim = await data.staffGetClaim(world.handler, {
      reference: world.records.claimA.reference,
    });
    const visibilities = claim.timeline.flatMap((t) => (t.kind === "event" ? [t.visibility] : []));
    expect(visibilities.sort((a, b) => a.localeCompare(b))).toEqual(["customer", "internal"]);
  });

  it("refuses an admin who is also the customer their own claim and referral", async () => {
    const { adminCustomer, records } = world;
    expect(
      await codeOf(() =>
        data.staffGetClaim(adminCustomer, { reference: records.adminClaim.reference }),
      ),
    ).toBe("CONFLICT_OF_INTEREST");
    expect(
      await codeOf(() =>
        data.staffGetReferral(adminCustomer, {
          reference: records.adminReferral.quote.reference,
          product: "car",
        }),
      ),
    ).toBe("CONFLICT_OF_INTEREST");
  });

  it("leaves an admin's own records out of their lists", async () => {
    const { adminCustomer, records } = world;
    const claimIds = (await data.staffListClaims(adminCustomer, { owner: "all" })).rows.map(
      (c) => c.id,
    );
    expect(claimIds).toContain(records.claimA.id);
    expect(claimIds).not.toContain(records.adminClaim.id);
    const itemIds = (await data.staffListReferrals(adminCustomer, {})).rows.map(
      (r) => r.quoteItemId,
    );
    expect(itemIds).toContain(records.referralA.item.id);
    expect(itemIds).not.toContain(records.adminReferral.item.id);
  });

  it("never lists a draft (6.10, decision 3)", async () => {
    const page = await data.staffListClaims(world.handler, { owner: "all", status: "open" });
    expect(page.rows.map((c) => c.id)).not.toContain(world.records.draftClaimA.id);
    expect(
      await codeOf(() =>
        data.staffListClaims(world.handler, { owner: "all", status: "draft" as "open" }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("shows staff with no customer row everyone's records", async () => {
    const { handlerNoCustomer, records } = world;
    const claimIds = (await data.staffListClaims(handlerNoCustomer, { owner: "all" })).rows.map(
      (c) => c.id,
    );
    expect(claimIds).toContain(records.claimA.id);
    expect(claimIds).toContain(records.adminClaim.id);
    const itemIds = (await data.staffListReferrals(handlerNoCustomer, {})).rows.map(
      (r) => r.quoteItemId,
    );
    expect(itemIds).toContain(records.referralA.item.id);
    expect(itemIds).toContain(records.adminReferral.item.id);
  });

  it("drops a decided referral from the queue but keeps it readable with its history", async () => {
    const { handler, records } = world;
    const db = getDb();
    const itemId = records.referralA.item.id;
    await db.update(quoteItems).set({ outcome: "quoted" }).where(eq(quoteItems.id, itemId));
    await db
      .insert(underwritingDecisions)
      .values({ quoteItemId: itemId, outcome: "quoted", decidedBy: handler!.userId });
    const queue = (await data.staffListReferrals(handler, {})).rows.map((r) => r.quoteItemId);
    expect(queue).not.toContain(itemId);
    const referral = await data.staffGetReferral(handler, {
      reference: records.referralA.quote.reference,
      product: "car",
    });
    expect(referral.history.map((d) => d.outcome).sort((a, b) => a.localeCompare(b))).toEqual([
      "quoted",
      "referred",
    ]);
  });

  it("returns an item still marked referred even with no decision row", async () => {
    const { quote, items } = await makeQuote();
    const itemId = items[0]!.item.id;
    await getDb()
      .update(quoteItems)
      .set({ outcome: "referred", reasonCode: "high_vehicle_value" })
      .where(eq(quoteItems.id, itemId));
    const referral = await data.staffGetReferral(world.handler, {
      reference: quote.reference,
      product: "car",
    });
    expect(referral.quoteItemId).toBe(itemId);
    expect(referral.history).toEqual([]);
  });

  it("treats an item that was never referred as not found", async () => {
    const { quote } = await makeQuote();
    expect(
      await codeOf(() =>
        data.staffGetReferral(world.handler, { reference: quote.reference, product: "car" }),
      ),
    ).toBe("NOT_FOUND");
  });

  it.each(["", "not-a-uuid", "'; drop table claims;--", randomUUID()])(
    "treats the id %j as not found",
    async (id) => {
      const { handler } = world;
      expect(await codeOf(() => data.staffGetClaim(handler, { reference: id }))).toBe("NOT_FOUND");
      expect(
        await codeOf(() => data.staffGetReferral(handler, { reference: id, product: "car" })),
      ).toBe("NOT_FOUND");
    },
  );

  it.each([0, 101, -1, 1.5])("treats limit %j as not found", async (limit) => {
    const { handler } = world;
    expect(
      await codeOf(() =>
        data.staffListClaims(handler, { owner: "H-1", after: { at: "x", id: "y" } }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await codeOf(() =>
        data.staffListReferrals(handler, { after: { at: String(limit), id: "" } }),
      ),
    ).toBe("NOT_FOUND");
  });
});

describe("audit of staff views (4.5b)", () => {
  const keys = parseKeys(process.env.AUDIT_HMAC_KEYS, process.env.AUDIT_HMAC_ACTIVE_VERSION);
  const auditRows = () => getDb().select().from(auditLog).orderBy(asc(auditLog.id));

  it("writes one claim.viewed row when a handler opens a claim", async () => {
    const { handler, records } = world;
    await data.staffGetClaim(handler, { reference: records.claimA.reference });
    expect(await auditRows()).toMatchObject([
      {
        action: "claim.viewed",
        entityType: "claim",
        entityId: records.claimA.id,
        actorUserId: handler!.userId,
        actorRole: "claims_handler",
        changes: null,
      },
    ]);
  });

  it("writes one referral.viewed row when a handler opens a referral", async () => {
    const { handler, records } = world;
    await data.staffGetReferral(handler, {
      reference: records.referralA.quote.reference,
      product: "car",
    });
    expect(await auditRows()).toMatchObject([
      {
        action: "referral.viewed",
        entityType: "quote_item",
        entityId: records.referralA.item.id,
        actorUserId: handler!.userId,
        actorRole: "claims_handler",
        changes: null,
      },
    ]);
  });

  it("writes nothing for a conflict of interest, a missing record or a customer", async () => {
    const { adminCustomer, customerA, handler, records } = world;
    expect(
      await codeOf(() =>
        data.staffGetClaim(adminCustomer, { reference: records.adminClaim.reference }),
      ),
    ).toBe("CONFLICT_OF_INTEREST");
    expect(
      await codeOf(() =>
        data.staffGetReferral(adminCustomer, {
          reference: records.adminReferral.quote.reference,
          product: "car",
        }),
      ),
    ).toBe("CONFLICT_OF_INTEREST");
    expect(await codeOf(() => data.staffGetClaim(handler, { reference: "KRB-C-00000" }))).toBe(
      "NOT_FOUND",
    );
    expect(
      await codeOf(() =>
        data.staffGetReferral(handler, { reference: "KRB-Q-00000", product: "car" }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await codeOf(() => data.staffGetClaim(customerA, { reference: records.claimA.reference })),
    ).toBe("FORBIDDEN");
    expect(await auditRows()).toHaveLength(0);
  });

  it("leaves a chain that verifies after a mix of views", async () => {
    const { handler, admin, records } = world;
    await data.staffGetClaim(handler, { reference: records.claimA.reference });
    await data.staffGetReferral(admin, {
      reference: records.referralA.quote.reference,
      product: "car",
    });
    await data.staffGetClaim(admin, { reference: records.claimA.reference });
    expect(await verifyAuditChain(getOwnerDb().$client, keys)).toMatchObject({
      ok: true,
      rows: 3,
    });
  });

  it("throws and writes nothing when the keys are missing, without leaking key text", async () => {
    // Malformed but key-like (too short), so there is key text that a leak would expose
    vi.stubEnv("AUDIT_HMAC_KEYS", "v1:AQEBAQEB");
    let thrown: unknown;
    let result: unknown;
    try {
      result = await data.staffGetClaim(world.handler, {
        reference: world.records.claimA.reference,
      });
    } catch (error) {
      thrown = error;
    }
    vi.unstubAllEnvs();
    expect(result).toBeUndefined();
    expect(thrown).toBeInstanceOf(AuditConfigError);
    const message = (thrown as Error).message;
    expect(message).toMatch(/Audit \(4\.5b\)/);
    expect(message).not.toContain("AQEBAQEB");
    expect(message).not.toContain(process.env.DATABASE_URL ?? "<unset>");
    expect(message).not.toContain("kerb_app:");
    expect(await auditRows()).toHaveLength(0);
  });
});

// Every module in src/server/data/ except these, whether or not index.ts re-exports it. account.ts
// holds plain helpers for the actor lookup and closure, not protected reads (4.7); reference.ts is
// the catalogue and rates, the same for everyone and written only by the deploy (4.8); file-rows.ts
// is the upload row helpers behind the account hooks and the cleanup (4.10); job-rows.ts is the
// jobs table's helpers behind the runner (4.11); event-rows.ts is the guest funnel writes (5.1);
// postcode-rows.ts is the guest postcode cache (5.2); quote-rows.ts and save-quote.ts are a priced
// quote's row builder and its transaction (5.4), which 5.6 wraps in a protected write; checkout-rows.ts is the Stripe
// checkout, webhook and lapse-job row helpers (5.6b); multi-policy-rows.ts is the one-item saving's
// helpers behind the quote save and the checkout (6.1b); policy-version-rows.ts and
// policy-change-rows.ts are a policy's version and change rows behind 6.3b's protected writes;
// renewal-rows.ts is a renewal quote's row helpers behind the renewals job and 6.3e's writes;
// notification-rows.ts inserts the bell's rows inside other writes' transactions (6.6);
// failure-counts.ts is the daily failure digest's counts, read only by its job (8.1b, F-033).
const modules = import.meta.glob(
  [
    "./*.ts",
    "!./*.test.ts",
    "!./index.ts",
    "!./define.ts",
    "!./summaries.ts",
    "!./account.ts",
    "!./reference.ts",
    "!./file-rows.ts",
    "!./job-rows.ts",
    "!./event-rows.ts",
    "!./postcode-rows.ts",
    "!./quote-rows.ts",
    "!./save-quote.ts",
    "!./pay-quote.ts",
    "!./checkout-rows.ts",
    "!./multi-policy-rows.ts",
    "!./policy-version-rows.ts",
    "!./policy-change-rows.ts",
    // Kerbie's action rows, inside the propose and decide transactions (7.5)
    "!./kerbie-action-rows.ts",
    "!./renewal-rows.ts",
    "!./failure-counts.ts",
    "!./notification-rows.ts",
    "!./claim-staff-rows.ts",
    "!./review-rows.ts",
    // A referral's rebuilt request and re-totals, behind 6.11's protected reads and decide write
    "!./referral-rows.ts",
    // Cover a customer already holds, read inside the save, checkout and My quotes reads (6.1c)
    "!./held-cover-rows.ts",
    // A policy's underwriting approvals, inside 6.11b's change, decide and purchase writes
    "!./policy-approval-rows.ts",
    // A referred change's context, price and queue rows, behind 6.11b's staff reads and write
    "!./change-referral-rows.ts",
    // The imports.check job's store and reject helpers, and starting the job (6.12)
    "!./import-rows.ts",
    // The 6.13 import endpoint's page reads, collected_at stamp and pull log: no actor, the
    // pipeline key gates the route (src/server/imports/pipeline-endpoint.ts)
    "!./import-pull-rows.ts",
    // What `vp run marketing:files` reads (6.14): no actor, a local script behind the seed's host
    // guard (scripts/marketing-files.ts)
    "!./marketing-fact-rows.ts",
    // Kerbie's kill switch (7.2): no actor; the chat and status routes read it before anything
    // else, for guests too, and only `vp run kerbie:switch` writes it
    "!./kerbie-settings.ts",
    // Kerbie's spend ledger and usage report (7.3): no actor; the chat route reserves and settles
    // for guests too, and the report is `vp run kerbie:usage`'s
    "!./ai-spend.ts",
    "!./ai-usage-report.ts",
  ],
  {
    eager: true,
  },
) as Record<string, Record<string, unknown>>;
const found = Object.entries(modules).flatMap(([file, exports]) =>
  Object.entries(exports)
    // Writes join the suite in 6.10 (decision 7)
    .filter(
      ([, value]) => typeof value === "function" && (value as { kind?: string }).kind !== "write",
    )
    .map(([name, read]) => ({ label: `${file} ${name}`, name, read })),
);
const indexed = new Set(Object.values(data));

describe("completeness", () => {
  it("finds the data modules", () => {
    expect(found.length).toBeGreaterThan(0);
  });

  it.each(found)(
    "$label is exported from index.ts, declares access and has a case",
    ({ name, read }) => {
      expect(indexed.has(read as never), `${name} is not exported from index.ts`).toBe(true);
      expect(typeof (read as AnyRead).access, `${name} has no access`).toBe("string");
      expect(
        cases.some((c) => c.read === read),
        `${name} is missing from the cases table`,
      ).toBe(true);
    },
  );
});

// Customer to customer (8.1a): every customer write, called as customer B with customer A's
// reference or id, is NOT_FOUND and changes nothing of A's. Staff writes are refused by
// permission (their own suites); `writeCases` must name every other write, or the completeness
// test below fails.

// oxlint-disable-next-line typescript/no-explicit-any
type AnyWrite = DataWrite<any>;

interface WriteCase {
  write: AnyWrite;
  input: (world: World, notificationA: string) => unknown;
}

const draftRef = (w: World) => w.records.draftClaimA.reference;
const review = {
  rating: 4,
  tags: ["claims"],
  title: "Sorted fast",
  body: "Sent photos the same evening and paid in two weeks.",
};

const writeCases: WriteCase[] = [
  {
    write: claimDrafts.startMyClaim,
    input: (w) => ({ policyReference: w.records.policyA.reference, incidentType: "collision" }),
  },
  {
    write: claimDrafts.saveMyClaimIncident,
    input: (w) => ({ reference: draftRef(w), version: 1, incidentType: "collision" }),
  },
  {
    write: claimDrafts.saveMyClaimDetails,
    input: (w) => ({
      reference: draftRef(w),
      version: 1,
      mode: "draft",
      chips: {},
      policeAttended: false,
      thirdParties: [],
    }),
  },
  { write: claimDrafts.deleteMyClaimDraft, input: (w) => ({ reference: draftRef(w) }) },
  {
    write: claimDrafts.submitMyClaim,
    input: (w) => ({ reference: draftRef(w), version: 1, declarationAccepted: true }),
  },
  {
    write: data.sendMyClaimMessage,
    input: (w) => ({ reference: w.records.claimA.reference, body: "Any news on my claim?" }),
  },
  {
    write: data.markMyClaimSeen,
    input: (w) => ({ reference: w.records.claimA.reference, upTo: new Date().toISOString() }),
  },
  {
    write: data.createUpload,
    input: (w) => ({
      kind: "claim_photo",
      parentId: w.records.draftClaimA.id,
      mime: "image/webp",
      sizeBytes: 900_000,
      thumbSizeBytes: 30_000,
      width: 2048,
      height: 1536,
    }),
  },
  { write: data.confirmUpload, input: (w) => ({ fileId: w.records.fileA.id }) },
  { write: data.deleteMyFile, input: (w) => ({ fileId: w.records.fileA.id }) },
  { write: data.markMyNotificationsRead, input: (_w, notificationA) => ({ ids: [notificationA] }) },
  {
    write: data.submitMyReview,
    input: (w) => ({ ...review, reference: w.records.policyA.reference, turnstileToken: "tok" }),
  },
  {
    write: data.updateMyReview,
    input: (w) => ({ ...review, reference: w.records.policyA.reference, turnstileToken: "tok" }),
  },
];

/** Writes that take no record of anyone's: they act on the signed-in customer alone */
const ownOnlyWrites = new Set<unknown>([data.updateMyPhone]);

/** Writes gated by a staff permission inside the write (their own suites attack them) */
const staffOnlyWrites = new Set<unknown>([
  data.createImportUpload,
  data.confirmImportUpload,
  data.auditVerify,
]);

/**
 * Writes outside this folder with their own customer-to-customer test, keyed by "file name" under
 * src/server/. The census below checks each test file still holds the title, so a pointer can't
 * go stale. The quote saves look a reuseQuoteId up within the caller's own customer only.
 */
const coveredElsewhere: Record<string, { test: string; title: string }> = {
  "quote/save.ts saveCarQuote": {
    test: "src/server/quote/save.int.test.ts",
    title: "never reuses another customer's quote",
  },
  "quote/save.ts saveHomeQuote": {
    test: "src/server/quote/save.int.test.ts",
    title: "never reuses another customer's quote",
  },
  "quote/save.ts saveBundleQuote": {
    test: "src/server/quote/save.int.test.ts",
    title: "never reuses another customer's quote",
  },
  "quote/checkout.ts startCheckout": {
    test: "src/server/quote/checkout.int.test.ts",
    title: "treats another customer's quote as not found",
  },
  "kerbie/actions/decide.ts confirmKerbieAction": {
    test: "src/server/kerbie/actions/decide.int.test.ts",
    title: "treats another customer's action as not found",
  },
  "policy-changes/writes.ts priceMyPolicyChange": {
    test: "src/server/policy-changes/change.int.test.ts",
    title: "treats another customer's policy as not found",
  },
  "policy-changes/writes.ts confirmMyPolicyChange": {
    test: "src/server/policy-changes/change.int.test.ts",
    title: "treats another customer's change as not found",
  },
  "policy-changes/writes.ts abandonMyPolicyChange": {
    test: "src/server/policy-changes/change.int.test.ts",
    title: "treats another customer's change as not found",
  },
  "policy-changes/writes.ts keepMyPolicy": {
    test: "src/server/policy-changes/change.int.test.ts",
    title: "treats another customer's change as not found",
  },
  "policy-changes/writes.ts priceMyApprovedChange": {
    test: "src/server/policy-changes/change.int.test.ts",
    title: "treats another customer's change as not found",
  },
  "policy-changes/writes.ts sendMyChangeForReview": {
    test: "src/server/policy-changes/review.int.test.ts",
    title: "another customer can't send one for this policy",
  },
  "policy-changes/writes.ts withdrawMyChange": {
    test: "src/server/policy-changes/review.int.test.ts",
    title: "another customer can't withdraw it",
  },
  "renewals/writes.ts saveMyRenewal": {
    test: "src/server/renewals/writes.int.test.ts",
    title: "refuses once the payment day has come, and another customer's policy",
  },
  "renewals/writes.ts payMyRenewal": {
    test: "src/server/renewals/writes.int.test.ts",
    title: "won't take another customer's payment for this policy's renewal",
  },
};

/**
 * Every server module, for the write census: a write defined anywhere under src/server/, not only
 * in this folder, must be listed (8.1a final review)
 */
const serverModules = import.meta.glob(
  ["../**/*.ts", "!../**/*.test.ts", "!../**/*.int.test.ts", "!../**/*.d.ts"],
  { eager: true },
) as Record<string, Record<string, unknown>>;

/** Everything of customer A's a write could touch, to prove a refused write changed nothing */
async function recordsOfA(w: World) {
  const db = getDb();
  const customerId = w.customerA!.customerId!;
  const claimIds = [w.records.claimA.id, w.records.draftClaimA.id];
  return JSON.stringify({
    claims: await db
      .select()
      .from(claims)
      .where(eq(claims.customerId, customerId))
      .orderBy(asc(claims.id)),
    events: await db
      .select()
      .from(claimEvents)
      .where(inArray(claimEvents.claimId, claimIds))
      .orderBy(asc(claimEvents.id)),
    files: await db
      .select()
      .from(files)
      .where(inArray(files.id, [w.records.fileA.id, w.records.reviewPhotoA.id]))
      .orderBy(asc(files.id)),
    reviews: await db.select().from(reviews).where(eq(reviews.customerId, customerId)),
    notifications: await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, w.customerA!.userId)),
  });
}

describe("customer to customer: writes", () => {
  const writeCtx = { headers: new Headers({ "x-forwarded-for": "203.0.113.9" }) };
  let notificationA: string;

  beforeEach(async () => {
    // rateLimitSubject reads its secret from the whole auth env; reviews check Turnstile
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    setTurnstileVerifier(async () => true);
    const [row] = await getDb()
      .insert(notifications)
      .values({
        userId: world.customerA!.userId,
        type: "claim.updated",
        title: "Update",
        body: "Your claim moved on.",
      })
      .returning({ id: notifications.id });
    notificationA = row!.id;
  });
  afterEach(() => setTurnstileVerifier(null));

  it.each(writeCases.map((c) => ({ ...c, name: nameOf(c.write) })))(
    "$name as customer B on A's record is NOT_FOUND and changes nothing",
    async ({ write, input }) => {
      const before = await recordsOfA(world);
      const call = () =>
        write(
          world.customerB,
          { input: input(world, notificationA), idempotencyKey: randomUUID() },
          writeCtx,
        );
      const code = await codeOf(async () => {
        const result = await call();
        // A write that answers instead of throwing must not have done anything either
        if (result.ok && write === data.markMyNotificationsRead) {
          expect(result.data).toEqual({ marked: 0 });
          throw new AuthzError("NOT_FOUND");
        }
        expect(result, "the write should refuse, not succeed or fail validation").toBeUndefined();
      });
      expect(code).toBe("NOT_FOUND");
      expect(await recordsOfA(world)).toBe(before);
    },
  );

  const writes = Object.entries(serverModules).flatMap(([file, exports]) =>
    Object.entries(exports)
      .filter(
        ([, value]) => typeof value === "function" && (value as { kind?: string }).kind === "write",
      )
      .map(([name, write]) => ({ label: `${file} ${name}`, file, name, write })),
  );

  it("finds the writes", () => {
    expect(writes.length).toBeGreaterThan(writeCases.length);
  });

  it.each(Object.entries(coveredElsewhere))(
    "%s's own cross-account test still exists",
    (_, { test, title }) => {
      expect(readFileSync(test, "utf8"), test).toContain(title);
    },
  );

  it.each(writes)(
    "$label has a cross-account case, or a reason it needs none",
    ({ file, name, write }) => {
      const covered =
        name.startsWith("staff") ||
        staffOnlyWrites.has(write) ||
        ownOnlyWrites.has(write) ||
        `${file.replace(/^\.\.\//, "")} ${name}` in coveredElsewhere ||
        writeCases.some((c) => c.write === write);
      expect(covered, `${name} is missing from writeCases`).toBe(true);
    },
  );
});

function nameOf(write: unknown) {
  return (
    Object.entries({ ...data, ...claimDrafts }).find(([, value]) => value === write)?.[0] ??
    "unknown write"
  );
}
