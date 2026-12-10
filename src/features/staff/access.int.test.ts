import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { resolveActor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { truncateAll } from "#/test/db";
import { makeCustomer, makeStaff } from "#/test/factories";

import { landingFor, staffAccessFor } from "./access";

// What the /staff route guard decides (4.5), from the real actor resolution.

beforeEach(truncateAll);

const stamped = { twoFactorVerifiedAt: new Date() };
const owing = { twoFactorVerifiedAt: null };
afterAll(closeDb);

describe("staffAccessFor", () => {
  it("treats a signed-out visitor as a guest", () => {
    expect(staffAccessFor(null)).toBe("guest");
  });

  it("treats a customer as a customer", async () => {
    const customer = await makeCustomer();
    expect(staffAccessFor(await resolveActor(getDb(), customer.userId))).toBe("customer");
  });

  it("treats a deactivated handler as a customer", async () => {
    const { userId } = await makeStaff({
      startedAt: new Date("2019-01-01"),
      deactivatedAt: new Date("2020-01-01"),
    });
    expect(staffAccessFor(await resolveActor(getDb(), userId))).toBe("customer");
  });

  it("treats staff with no roles as a customer, since they hold no permission", async () => {
    const { userId } = await makeStaff({ roles: [] });
    expect(staffAccessFor(await resolveActor(getDb(), userId))).toBe("customer");
  });

  it("lets in a handler whose session has given a code", async () => {
    const { userId } = await makeStaff();
    expect(staffAccessFor(await resolveActor(getDb(), userId, stamped))).toBe("staff");
  });

  // 4.6, call 14
  it("sends staff without 2FA to set it up", async () => {
    const { userId } = await makeStaff({ twoFactor: false });
    expect(staffAccessFor(await resolveActor(getDb(), userId, stamped))).toBe("needs_two_factor");
  });

  it("asks staff whose session owes a code for it", async () => {
    const { userId } = await makeStaff();
    expect(staffAccessFor(await resolveActor(getDb(), userId))).toBe("needs_code");
    expect(staffAccessFor(await resolveActor(getDb(), userId, owing))).toBe("needs_code");
  });

  it("treats roleless staff owing a code as a customer (Review Focus 5)", async () => {
    const { userId } = await makeStaff({ roles: [] });
    expect(staffAccessFor(await resolveActor(getDb(), userId, owing))).toBe("customer");
  });
});

describe("landingFor (6.10, decision 1)", () => {
  const signedIn = { twoFactorVerifiedAt: new Date() };

  it("is /staff/claims for a handler and an admin", async () => {
    for (const roles of [["claims_handler"], ["admin"]] as const) {
      const member = await makeStaff({ roles: [...roles] });
      expect(landingFor(await resolveActor(getDb(), member.userId, signedIn))).toBe(
        "/staff/claims",
      );
    }
  });

  it("is /staff for a data uploader, which opens Imports (6.12, decision 3)", async () => {
    const uploader = await makeStaff({ roles: ["data_uploader"] });
    expect(landingFor(await resolveActor(getDb(), uploader.userId, signedIn))).toBe("/staff");
  });

  it("is /account for a customer, a guest and staff with no role", async () => {
    const customer = await makeCustomer();
    expect(landingFor(await resolveActor(getDb(), customer.userId))).toBe("/account");
    expect(landingFor(null)).toBe("/account");
    const roleless = await makeStaff({ roles: [] });
    expect(landingFor(await resolveActor(getDb(), roleless.userId, signedIn))).toBe("/account");
  });
});
