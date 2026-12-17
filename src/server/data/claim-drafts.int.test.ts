import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// A seam for the rollback test: queueEmail throws while `failEmail.on` is set
const failEmail = vi.hoisted(() => ({ on: false }));
vi.mock("#/server/jobs/email", async (original) => {
  const real = await original<typeof import("#/server/jobs/email")>();
  return {
    ...real,
    queueEmail: (...args: Parameters<typeof real.queueEmail>) => {
      if (failEmail.on) throw new Error("email queue down");
      return real.queueEmail(...args);
    },
  };
});

import { todayIso } from "#/features/quote/schemas/dates";
import { resolveActor, type Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import {
  auditLog,
  claimEvents,
  claimThirdParties,
  claims,
  files,
  jobs,
  notifications,
  policies,
} from "#/server/db/schema";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makeFile, makePolicy, makeUser } from "#/test/factories";

import {
  CANT_CLAIM_ONLINE,
  STALE_CLAIM,
  SUBMIT_MISSING,
  SUBMIT_NO_DECLARATION,
  SUBMIT_PENDING_FILES,
  deleteMyClaimDraft,
  saveMyClaimDetails,
  saveMyClaimIncident,
  startMyClaim,
  submitMyClaim,
} from "./claim-drafts";
import { createUpload, deleteMyFile } from "./files";
import { getMyClaimDraft, getMyClaimsCentre, getMySubmittedClaim } from "./claims";

// Draft claims (6.4): start, save each step, delete, and the Claims centre's read. Every write is
// the signed-in customer's own, idempotent and version-checked, and writes no audit or events.

beforeAll(() => {
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-integration-secret-0123");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Kerb <hello@example.com>");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA");
});
beforeEach(async () => {
  await truncateAll();
  // Uploads and removals in the submit tests go to an in-memory store, never R2
  setObjectStore(new MemoryObjectStore());
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await closeDb();
});

const ctx = { headers: new Headers() };
const today = todayIso(new Date());
const dayOffset = (days: number) => todayIso(new Date(Date.now() + days * 86_400_000));

async function customer(email = "maya@example.test") {
  const user = await makeUser({ email });
  const row = await makeCustomer({ userId: user.id });
  const actor = (await resolveActor(getDb(), user.id))!;
  return { actor, customerId: row.id };
}

/** A policy whose cover started 60 days ago and runs another 300 */
function coverNow(customerId: string, product: "car" | "home" = "car", extra = {}) {
  return makePolicy({
    customerId,
    product,
    status: "active",
    startsOn: dayOffset(-60),
    endsOn: dayOffset(300),
    ...extra,
  });
}

const write = <I>(input: I) => ({ input, idempotencyKey: randomUUID() });

async function start(actor: Actor, policyReference: string, incidentType: string) {
  return startMyClaim(actor, write({ policyReference, incidentType }), ctx);
}

const filled = {
  day: dayOffset(-2),
  time: "08:30",
  location: "A4 Bath Road, Reading",
  description: "Another car reversed into mine at the lights.",
  chips: { otherVehicleInvolved: true, rearEnded: true },
  policeAttended: true,
  policeReference: "TVP-1234",
  thirdParties: [{ name: "Sam Lee", registration: "AB12 CDE" }],
};

async function versionOf(reference: string) {
  const [row] = await getDb().select().from(claims).where(eq(claims.reference, reference));
  return row!;
}

describe("startMyClaim", () => {
  it("starts a car draft and a home draft, with KRB-C references below 90000", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId, "car");
    const home = await coverNow(customerId, "home");
    const a = await start(actor, car.reference, "collision");
    const b = await start(actor, home.reference, "escape_of_water");
    for (const result of [a, b]) {
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.data.resumed).toBe(false);
      expect(result.data.reference).toMatch(/^KRB-C-[0-8][0-9]{4}$/);
    }
    const rows = await getDb().select().from(claims);
    expect(rows.map((r) => r.status)).toEqual(["draft", "draft"]);
    expect(rows.map((r) => r.incidentType).sort()).toEqual(["collision", "escape_of_water"]);
  });

  it("refuses another customer's policy as not found", async () => {
    const { customerId } = await customer("a@example.test");
    const { actor: other } = await customer("b@example.test");
    const policy = await coverNow(customerId);
    await expect(start(other, policy.reference, "collision")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("refuses a lapsed, cancelled, not-yet-started or ended policy", async () => {
    const { actor, customerId } = await customer();
    const policies = [
      await coverNow(customerId, "car", { status: "lapsed" }),
      await coverNow(customerId, "car", { status: "cancelled", cancelledAt: new Date() }),
      await coverNow(customerId, "car", { startsOn: dayOffset(3), endsOn: dayOffset(368) }),
      await coverNow(customerId, "car", { startsOn: dayOffset(-400), endsOn: dayOffset(-35) }),
    ];
    for (const policy of policies) {
      const result = await start(actor, policy.reference, "collision");
      expect(result.ok, policy.status).toBe(false);
      if (!result.ok) expect(result.error.message).toBe(CANT_CLAIM_ONLINE);
    }
    expect(await getDb().select().from(claims)).toHaveLength(0);
  });

  it("refuses glass on home and escape_of_water on car", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId, "car");
    const home = await coverNow(customerId, "home");
    expect((await start(actor, home.reference, "glass")).ok).toBe(false);
    expect((await start(actor, car.reference, "escape_of_water")).ok).toBe(false);
  });

  it("a second start resumes the draft; two concurrent starts make one draft", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId);
    const first = await start(actor, car.reference, "collision");
    const again = await start(actor, car.reference, "glass");
    expect(again).toEqual({
      ok: true,
      data: { reference: first.ok && first.data.reference, resumed: true },
    });
    expect((await versionOf(first.ok ? first.data.reference : "")).incidentType).toBe("collision");

    const home = await coverNow(customerId, "home");
    const both = await Promise.all([
      start(actor, home.reference, "fire"),
      start(actor, home.reference, "storm"),
    ]);
    const refs = both.map((r) => (r.ok ? r.data.reference : null));
    expect(refs[0]).toBe(refs[1]);
    expect(both.map((r) => r.ok && r.data.resumed).sort((a, b) => Number(a) - Number(b))).toEqual([
      false,
      true,
    ]);
    expect((await getDb().select().from(claims).where(eq(claims.policyId, home.id))).length).toBe(
      1,
    );
  });
});

describe("saving the steps", () => {
  async function draft(product: "car" | "home" = "car") {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId, product);
    const result = await start(actor, policy.reference, product === "car" ? "collision" : "fire");
    if (!result.ok) throw new Error("start failed");
    return { actor, policy, reference: result.data.reference };
  }

  const save = (actor: Actor, reference: string, version: number, mode: string, details: object) =>
    saveMyClaimDetails(actor, write({ reference, version, mode, ...details }), ctx);

  it("draft mode saves blanks; submit mode needs day, location and description", async () => {
    const { actor, reference } = await draft();
    const blank = { chips: {}, policeAttended: false, thirdParties: [] };
    const drafted = await save(actor, reference, 1, "draft", blank);
    expect(drafted).toEqual({ ok: true, data: { version: 2 } });
    const submitted = await save(actor, reference, 2, "submit", blank);
    expect(submitted.ok).toBe(false);
    if (!submitted.ok) {
      expect(Object.keys(submitted.error.fields)).toEqual(
        expect.arrayContaining(["day", "location", "description"]),
      );
    }
    const ok = await save(actor, reference, 2, "submit", filled);
    expect(ok).toEqual({ ok: true, data: { version: 3 } });
    const row = await versionOf(reference);
    expect(row.incidentLocation).toBe("A4 Bath Road, Reading");
    expect(row.otherVehicleInvolved).toBe(true);
    expect(row.policeReference).toBe("TVP-1234");
    expect(row.status).toBe("draft");
  });

  it("refuses a day before starts_on or after today, with a field error on day", async () => {
    const { actor, reference } = await draft();
    for (const day of [dayOffset(-61), dayOffset(1)]) {
      const result = await save(actor, reference, 1, "draft", { ...filled, day });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.fields.day).toBeTruthy();
    }
    // Midnight, so today's save never lands later than now (filled's 08:30 did before 08:30)
    const now = { ...filled, day: today, time: "00:00" };
    expect((await save(actor, reference, 1, "draft", now)).ok).toBe(true);
  });

  it("refuses a time later today, with a field error on time", async () => {
    const { actor, reference } = await draft();
    const result = await save(actor, reference, 1, "draft", { ...filled, day: dayOffset(1) });
    expect(result.ok).toBe(false);
    // Today at a moment an hour from now, rounded up to the quarter hour
    const soon = new Date(Date.now() + 75 * 60_000);
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .format(soon)
      .replace(
        /:(\d\d)$/,
        (_m, mm: string) => `:${String(Math.floor(Number(mm) / 15) * 15).padStart(2, "0")}`,
      );
    const day = todayIso(soon);
    const later = await save(actor, reference, 1, "draft", { ...filled, day, time });
    expect(later.ok).toBe(false);
    if (!later.ok) expect(later.error.fields.time ?? later.error.fields.day).toBeTruthy();
  });

  it("refuses homeUninhabitable on a car claim", async () => {
    const { actor, reference } = await draft();
    const result = await save(actor, reference, 1, "draft", {
      ...filled,
      chips: { homeUninhabitable: true },
    });
    expect(result.ok).toBe(false);
  });

  it("turning the third-party chip off removes the parties; police off clears the reference", async () => {
    const { actor, reference } = await draft();
    await save(actor, reference, 1, "draft", filled);
    expect(await getDb().select().from(claimThirdParties)).toHaveLength(1);
    await save(actor, reference, 2, "draft", {
      ...filled,
      chips: { otherVehicleInvolved: false },
      policeAttended: false,
    });
    expect(await getDb().select().from(claimThirdParties)).toHaveLength(0);
    expect((await versionOf(reference)).policeReference).toBeNull();
  });

  it("home's other people keep no registration", async () => {
    const { actor, reference } = await draft("home");
    await save(actor, reference, 1, "draft", {
      ...filled,
      chips: { someoneElseResponsible: true },
      thirdParties: [{ name: "Upstairs flat", registration: "AB12 CDE" }],
    });
    const [party] = await getDb().select().from(claimThirdParties);
    expect(party!.name).toBe("Upstairs flat");
    expect(party!.registration).toBeNull();
  });

  it("a stale version is refused; a replay with the same key returns the first result and bumps version once", async () => {
    const { actor, reference } = await draft();
    const envelope = write({ reference, version: 1, mode: "draft", ...filled });
    const first = await saveMyClaimDetails(actor, envelope, ctx);
    const replay = await saveMyClaimDetails(actor, envelope, ctx);
    expect(replay).toEqual(first);
    expect((await versionOf(reference)).version).toBe(2);

    const stale = await save(actor, reference, 1, "draft", filled);
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.message).toBe(STALE_CLAIM);
  });

  it("changing the type keeps the product's own chips", async () => {
    const { actor, reference } = await draft();
    await save(actor, reference, 1, "draft", filled);
    const changed = await saveMyClaimIncident(
      actor,
      write({ reference, version: 2, incidentType: "theft" }),
      ctx,
    );
    expect(changed).toEqual({ ok: true, data: { version: 3 } });
    const row = await versionOf(reference);
    expect(row.incidentType).toBe("theft");
    expect(row.otherVehicleInvolved).toBe(true);
    const wrong = await saveMyClaimIncident(
      actor,
      write({ reference, version: 3, incidentType: "storm" }),
      ctx,
    );
    expect(wrong.ok).toBe(false);
  });

  it("another customer's draft is not found for every write", async () => {
    const { reference } = await draft();
    const { actor: other } = await customer("other@example.test");
    await expect(save(other, reference, 1, "draft", filled)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      saveMyClaimIncident(other, write({ reference, version: 1, incidentType: "glass" }), ctx),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteMyClaimDraft(other, write({ reference }), ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("deleteMyClaimDraft", () => {
  it("removes the draft, its parties and lets go of its files", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const started = await start(actor, policy.reference, "collision");
    const reference = started.ok ? started.data.reference : "";
    await saveMyClaimDetails(
      actor,
      write({ reference, version: 1, mode: "draft", ...filled }),
      ctx,
    );
    const claim = await versionOf(reference);
    const file = await makeFile({ claimId: claim.id, kind: "claim_photo", status: "ready" });

    expect(await deleteMyClaimDraft(actor, write({ reference }), ctx)).toEqual({
      ok: true,
      data: { deleted: true },
    });
    expect(await getDb().select().from(claims)).toHaveLength(0);
    expect(await getDb().select().from(claimThirdParties)).toHaveLength(0);
    const [left] = await getDb().select().from(files).where(eq(files.id, file.id));
    expect(left!.status).toBe("deleted");
  });

  it("delete and save refuse a submitted claim", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const claim = await makeClaim({ policyId: policy.id, customerId, status: "received" });
    await expect(
      deleteMyClaimDraft(actor, write({ reference: claim.reference }), ctx),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      saveMyClaimDetails(
        actor,
        write({ reference: claim.reference, version: 1, mode: "draft", ...filled }),
        ctx,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("the reads", () => {
  it("getMyClaimsCentre sorts drafts, open and past, and lists only eligible policies with their draft reference", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId, "car");
    const home = await coverNow(customerId, "home");
    await coverNow(customerId, "car", { status: "lapsed" });
    const started = await start(actor, car.reference, "collision");
    await makeClaim({ policyId: home.id, customerId, status: "assessing" });
    await makeClaim({ policyId: home.id, customerId, status: "settled" });
    await makeClaim({ policyId: car.id, customerId, status: "declined" });

    const centre = await getMyClaimsCentre(actor, {});
    expect(centre.eligiblePolicies.map((p) => p.reference).sort()).toEqual(
      [car.reference, home.reference].sort(),
    );
    const carOption = centre.eligiblePolicies.find((p) => p.reference === car.reference)!;
    expect(carOption.draftReference).toBe(started.ok && started.data.reference);
    expect(centre.drafts).toHaveLength(1);
    expect(centre.drafts[0]).toMatchObject({
      policyReference: car.reference,
      product: "car",
      incidentType: "collision",
      hasDetails: false,
    });
    expect(centre.open.map((c) => c.status)).toEqual(["assessing"]);
    expect(centre.past.map((c) => c.status).sort()).toEqual(["declined", "settled"]);
  });

  // Fix after 6.4: with nothing to claim on, the centre says why
  it("getMyClaimsCentre gives the earliest start of a bought policy not started yet, and whether there are any policies", async () => {
    const { actor, customerId } = await customer();
    expect(await getMyClaimsCentre(actor, {})).toMatchObject({
      nextStartsOn: null,
      hasPolicies: false,
    });
    await coverNow(customerId, "car", { startsOn: dayOffset(-400), endsOn: dayOffset(-35) });
    expect(await getMyClaimsCentre(actor, {})).toMatchObject({
      eligiblePolicies: [],
      nextStartsOn: null,
      hasPolicies: true,
    });
    await coverNow(customerId, "home", { startsOn: dayOffset(9), endsOn: dayOffset(370) });
    await coverNow(customerId, "car", { startsOn: dayOffset(3), endsOn: dayOffset(368) });
    // Cancelled before it started: never claimable, so it doesn't count
    await coverNow(customerId, "car", {
      status: "cancelled",
      cancelledAt: new Date(),
      startsOn: dayOffset(2),
      endsOn: dayOffset(367),
    });
    const centre = await getMyClaimsCentre(actor, {});
    expect(centre.eligiblePolicies).toEqual([]);
    expect(centre.nextStartsOn).toBe(dayOffset(3));
  });

  it("getMyClaimDraft returns the draft, says submitted for a sent claim, and hides others'", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId);
    const started = await start(actor, car.reference, "collision");
    const reference = started.ok ? started.data.reference : "";
    await saveMyClaimDetails(
      actor,
      write({ reference, version: 1, mode: "draft", ...filled }),
      ctx,
    );
    const read = await getMyClaimDraft(actor, { reference });
    expect(read.status).toBe("draft");
    if (read.status === "draft") {
      expect(read.claim.version).toBe(2);
      expect(read.claim.day).toBe(filled.day);
      expect(read.claim.time).toBe("08:30");
      expect(read.claim.chips.otherVehicleInvolved).toBe(true);
      expect(read.claim.thirdParties).toEqual([
        expect.objectContaining({ name: "Sam Lee", registration: "AB12 CDE" }),
      ]);
      expect(read.claim.policy.reference).toBe(car.reference);
    }
    const sent = await makeClaim({ policyId: car.id, customerId, status: "received" });
    expect(await getMyClaimDraft(actor, { reference: sent.reference })).toEqual({
      status: "submitted",
    });
    const { actor: other } = await customer("other@example.test");
    await expect(getMyClaimDraft(other, { reference })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("getMyClaimDraft returns the claim id, savedAt and the summed excess (6.5)", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId, "car", {
      compulsoryExcessPence: 25_000,
      voluntaryExcessPence: 10_000,
    });
    const started = await start(actor, car.reference, "collision");
    const reference = started.ok ? started.data.reference : "";
    const row = await versionOf(reference);
    const read = await getMyClaimDraft(actor, { reference });
    expect(read.status).toBe("draft");
    if (read.status !== "draft") return;
    expect(read.claim.id).toBe(row.id);
    expect(read.claim.savedAt).toEqual(row.updatedAt);
    expect(read.claim.excessPence).toBe(35_000);
  });

  it("the Claims centre's draft card says detailsComplete only when time, place and description are all saved (6.5)", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId);
    const started = await start(actor, car.reference, "collision");
    const reference = started.ok ? started.data.reference : "";
    const card = async () => (await getMyClaimsCentre(actor, {})).drafts[0]!;
    expect((await card()).detailsComplete).toBe(false);
    await saveMyClaimDetails(
      actor,
      write({ reference, version: 1, mode: "draft", ...filled, description: "" }),
      ctx,
    );
    expect((await card()).detailsComplete).toBe(false);
    await saveMyClaimDetails(
      actor,
      write({ reference, version: 2, mode: "draft", ...filled }),
      ctx,
    );
    expect((await card()).detailsComplete).toBe(true);
  });

  it("getMySubmittedClaim returns a submitted claim, says draft for a draft, and hides others' (6.5)", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId, "car", { compulsoryExcessPence: 35_000 });
    const submittedAt = new Date("2026-11-30T17:58:00Z");
    const sent = await makeClaim({
      policyId: car.id,
      customerId,
      status: "received",
      incidentType: "collision",
      submittedAt,
    });
    const read = await getMySubmittedClaim(actor, { reference: sent.reference });
    expect(read).toMatchObject({
      status: "submitted",
      claim: {
        reference: sent.reference,
        product: "car",
        incidentType: "collision",
        excessPence: 35_000,
        submittedAt,
        policy: { reference: car.reference },
      },
    });
    const started = await start(actor, car.reference, "glass");
    const draftRef = started.ok ? started.data.reference : "";
    expect(await getMySubmittedClaim(actor, { reference: draftRef })).toEqual({ status: "draft" });
    const { actor: other } = await customer("other@example.test");
    await expect(getMySubmittedClaim(other, { reference: sent.reference })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("no draft write adds audit_log, claim_events or jobs rows", async () => {
    const { actor, customerId } = await customer();
    const car = await coverNow(customerId);
    const started = await start(actor, car.reference, "collision");
    const reference = started.ok ? started.data.reference : "";
    await saveMyClaimDetails(
      actor,
      write({ reference, version: 1, mode: "submit", ...filled }),
      ctx,
    );
    await deleteMyClaimDraft(actor, write({ reference }), ctx);
    expect(await getDb().select().from(auditLog)).toHaveLength(0);
    expect(await getDb().select().from(claimEvents)).toHaveLength(0);
    expect(await getDb().select().from(jobs)).toHaveLength(0);
  });
});

describe("submitMyClaim", () => {
  /** A draft with step 2 filled in, ready to submit */
  async function readyDraft(actor: Actor, policyReference: string, incidentType = "collision") {
    const started = await start(actor, policyReference, incidentType);
    if (!started.ok) throw new Error("start failed");
    const { reference } = started.data;
    const details =
      incidentType === "collision"
        ? filled
        : { ...filled, chips: { someoneElseResponsible: false }, thirdParties: [] };
    const saved = await saveMyClaimDetails(
      actor,
      write({ reference, version: 1, mode: "submit", ...details }),
      ctx,
    );
    if (!saved.ok) throw new Error(`save failed: ${saved.error.message}`);
    return { reference, version: saved.data.version };
  }

  const submit = (actor: Actor, reference: string, version: number, key = randomUUID()) =>
    submitMyClaim(
      actor,
      { input: { reference, version, declarationAccepted: true }, idempotencyKey: key },
      ctx,
    );

  it("submits a complete car draft: received, times set, version bumped, one event, one audit row, one email", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const result = await submit(actor, reference, version);
    expect(result).toMatchObject({ ok: true, data: { reference, alreadySubmitted: false } });

    const row = await versionOf(reference);
    expect(row.status).toBe("received");
    expect(row.declarationAcceptedAt).toBeInstanceOf(Date);
    expect(row.submittedAt).toBeInstanceOf(Date);
    expect(row.version).toBe(version + 1);

    expect(await getDb().select().from(claimEvents)).toMatchObject([
      {
        claimId: row.id,
        type: "submitted",
        visibility: "customer",
        fromStatus: "draft",
        toStatus: "received",
        actorUserId: actor.userId,
      },
    ]);
    expect(await getDb().select().from(auditLog)).toMatchObject([
      { action: "claim.submitted", entityId: row.id },
    ]);
    const queued = await getDb().select().from(jobs);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      type: "email.send",
      idempotencyKey: `claim-received:${row.id}`,
      payload: { to: "maya@example.test", template: "claim_received" },
    });
    const params = (queued[0]!.payload as { params: Record<string, string> }).params;
    expect(params.reference).toBe(reference);
    // Nothing from the claim beyond its reference and the policy's line (decision 8)
    expect(Object.keys(params).sort()).toEqual(["name", "policyLine", "reference", "url"]);
    expect(params.policyLine).not.toBe("");
    expect(await getDb().select().from(auditLog)).toMatchObject([
      { actorUserId: actor.userId, changes: { status: { from: "draft", to: "received" } } },
    ]);
  });

  it("submit writes one claim.received notification with the copy and link (6.6, decision 15)", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    await submit(actor, reference, version);
    expect(await getDb().select().from(notifications)).toMatchObject([
      {
        userId: actor.userId,
        type: "claim.received",
        title: "We’ve received your claim",
        body: `Claim ${reference} was submitted.`,
        linkPath: `/account/claims/${reference}`,
        readAt: null,
      },
    ]);
  });

  it("a replayed submit writes no second notification", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const key = randomUUID();
    await submit(actor, reference, version, key);
    await submit(actor, reference, version, key);
    await submit(actor, reference, version);
    expect(await getDb().select().from(notifications)).toHaveLength(1);
  });

  it("a rolled-back submit leaves no notification", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    failEmail.on = true;
    try {
      await expect(submit(actor, reference, version)).rejects.toThrow("email queue down");
    } finally {
      failEmail.on = false;
    }
    expect(await getDb().select().from(notifications)).toHaveLength(0);
  });

  it("five submits at once, as many as the pool holds, all commit", async () => {
    const drafts = [];
    for (let i = 0; i < 5; i++) {
      const { actor, customerId } = await customer(`pool${i}@example.test`);
      const policy = await coverNow(customerId);
      drafts.push({ actor, ...(await readyDraft(actor, policy.reference)) });
    }
    const results = await Promise.all(drafts.map((d) => submit(d.actor, d.reference, d.version)));
    expect(results.every((r) => r.ok)).toBe(true);
  }, 15_000);

  it("two submits at once with different keys make one claim, one event, one audit row, one email", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const results = await Promise.all([
      submit(actor, reference, version),
      submit(actor, reference, version),
    ]);
    const sent = results.map((r) => (r.ok ? r.data.alreadySubmitted : null));
    expect(sent).toHaveLength(2);
    expect(sent).toEqual(expect.arrayContaining([false, true]));
    expect(await getDb().select().from(claimEvents)).toHaveLength(1);
    expect(await getDb().select().from(auditLog)).toHaveLength(1);
    expect(await getDb().select().from(jobs)).toHaveLength(1);
  });

  it("submits today's incident saved without a time, though 12:00 may still be ahead", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    // A minute from now stands in for "today at 12:00" before noon (6.4 stores a blank time so)
    await getDb()
      .update(claims)
      .set({ incidentAt: new Date(Date.now() + 60_000) })
      .where(eq(claims.reference, reference));
    expect((await submit(actor, reference, version)).ok).toBe(true);
  });

  it("refuses a location over 200 characters written outside the steps", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    await getDb()
      .update(claims)
      .set({ incidentLocation: "x".repeat(201) })
      .where(eq(claims.reference, reference));
    const result = await submit(actor, reference, version);
    expect(result).toMatchObject({ ok: false, error: { message: SUBMIT_MISSING.Details } });
  });

  it("submits a home draft with no files", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId, "home");
    const { reference, version } = await readyDraft(actor, policy.reference, "escape_of_water");
    expect((await submit(actor, reference, version)).ok).toBe(true);
    expect((await versionOf(reference)).status).toBe("received");
  });

  it("an error after the update rolls back everything", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    failEmail.on = true;
    try {
      await expect(submit(actor, reference, version)).rejects.toThrow("email queue down");
    } finally {
      failEmail.on = false;
    }
    expect((await versionOf(reference)).status).toBe("draft");
    expect(await getDb().select().from(claimEvents)).toHaveLength(0);
    expect(await getDb().select().from(auditLog)).toHaveLength(0);
  });

  it("the same idempotency key twice makes one claim, one event, one email", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const key = randomUUID();
    const first = await submit(actor, reference, version, key);
    const second = await submit(actor, reference, version, key);
    expect(second).toEqual(first);
    expect(await getDb().select().from(claimEvents)).toHaveLength(1);
    expect(await getDb().select().from(jobs)).toHaveLength(1);
  });

  it("a second submit with a new key returns alreadySubmitted with the reference", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    await submit(actor, reference, version);
    const again = await submit(actor, reference, version);
    expect(again).toMatchObject({ ok: true, data: { reference, alreadySubmitted: true } });
    expect(await getDb().select().from(claimEvents)).toHaveLength(1);
    expect(await getDb().select().from(jobs)).toHaveLength(1);
  });

  it("refuses a stale version", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const result = await submit(actor, reference, version - 1);
    expect(result).toMatchObject({ ok: false, error: { message: STALE_CLAIM } });
    expect((await versionOf(reference)).status).toBe("draft");
  });

  it("refuses another customer's draft as not found", async () => {
    const { actor, customerId } = await customer("a@example.test");
    const { actor: other } = await customer("b@example.test");
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    await expect(submit(other, reference, version)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses when the policy has lapsed or ended since the draft was saved", async () => {
    const { actor, customerId } = await customer();
    for (const change of [{ status: "lapsed" }, { endsOn: dayOffset(-1) }]) {
      const policy = await coverNow(customerId);
      const { reference, version } = await readyDraft(actor, policy.reference);
      await getDb().update(policies).set(change).where(eq(policies.id, policy.id));
      const result = await submit(actor, reference, version);
      expect(result).toMatchObject({ ok: false, error: { message: CANT_CLAIM_ONLINE } });
      expect((await versionOf(reference)).status).toBe("draft");
    }
  });

  it("refuses a draft missing its description, pointing at Details", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    await getDb().update(claims).set({ description: null }).where(eq(claims.reference, reference));
    const result = await submit(actor, reference, version);
    expect(result).toMatchObject({ ok: false, error: { message: SUBMIT_MISSING.Details } });
  });

  it("refuses a car chip set on a home claim", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId, "home");
    const { reference, version } = await readyDraft(actor, policy.reference, "escape_of_water");
    await getDb().update(claims).set({ rearEnded: true }).where(eq(claims.reference, reference));
    const result = await submit(actor, reference, version);
    expect(result).toMatchObject({ ok: false, error: { message: SUBMIT_MISSING.Details } });
  });

  it("refuses while a file is pending; a rejected one doesn't block; submits once the pending one is removed", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const { id: claimId } = await versionOf(reference);
    await makeFile({ claimId, status: "rejected" });
    const pending = await makeFile({ claimId, status: "pending" });
    const refused = await submit(actor, reference, version);
    expect(refused).toMatchObject({ ok: false, error: { message: SUBMIT_PENDING_FILES } });

    expect((await deleteMyFile(actor, { input: { fileId: pending.id } }, ctx)).ok).toBe(true);
    expect((await submit(actor, reference, version)).ok).toBe(true);
  });

  it("refuses without the declaration", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const result = await submitMyClaim(
      actor,
      { input: { reference, version, declarationAccepted: false }, idempotencyKey: randomUUID() },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, error: { message: SUBMIT_NO_DECLARATION } });
    expect((await versionOf(reference)).status).toBe("draft");
  });

  it("after submit, a file can't be removed but a new one can still be uploaded", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    const { id: claimId } = await versionOf(reference);
    const photo = await makeFile({ claimId, status: "ready" });
    await submit(actor, reference, version);
    expect((await deleteMyFile(actor, { input: { fileId: photo.id } }, ctx)).ok).toBe(false);
    const upload = await createUpload(
      actor,
      {
        input: {
          kind: "claim_document",
          parentId: claimId,
          mime: "application/pdf",
          sizeBytes: 1000,
        },
      },
      ctx,
    );
    expect(upload.ok).toBe(true);
  });

  it("a submitted claim frees the policy for a new draft", async () => {
    const { actor, customerId } = await customer();
    const policy = await coverNow(customerId);
    const { reference, version } = await readyDraft(actor, policy.reference);
    await submit(actor, reference, version);
    expect(await start(actor, policy.reference, "glass")).toMatchObject({
      ok: true,
      data: { resumed: false },
    });
  });
});
