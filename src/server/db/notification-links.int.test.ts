import { readFile } from "node:fs/promises";

import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { notifications } from "#/server/db/schema";
import { truncateAll } from "#/test/db";
import { makeClaim, makeUser } from "#/test/factories";

// 0032 (6.6, decision 16): the seed's old claim links (/claims/{uuid}, a page that never existed)
// point at the claim page by reference, or at the Claims centre when the claim is gone.

async function migration(): Promise<string> {
  const file = await readFile("drizzle/0032_notification_claim_links.sql", "utf8");
  return file.replace(/--> statement-breakpoint/g, "");
}

describe("notification claim links (0032)", () => {
  beforeEach(truncateAll);
  afterAll(closeDb);

  it("rewrites old links, sends a missing claim's to the Claims centre, leaves the rest, and runs twice", async () => {
    const db = getDb();
    const user = await makeUser();
    const claim = await makeClaim();
    const gone = "01a08a70-2340-79c7-811b-f5e750000000";
    const note = (title: string, linkPath: string) => ({
      userId: user.id,
      type: "claim.updated",
      title,
      body: "x",
      linkPath,
    });
    await db.insert(notifications).values([
      note("old", `/claims/${claim.id}`),
      note("gone", `/claims/${gone}`),
      note("new", `/account/claims/${claim.reference}`),
      note("other", "/account/policies"),
      // 36 characters of the right kind that aren't a uuid must not break the cast (final review)
      note("odd", `/claims/${"-".repeat(36)}`),
    ]);

    await db.execute(sql.raw(await migration()));
    await db.execute(sql.raw(await migration()));

    const links = Object.fromEntries(
      (await db.select().from(notifications)).map((n) => [n.title, n.linkPath]),
    );
    expect(links).toEqual({
      old: `/account/claims/${claim.reference}`,
      gone: "/account/claims",
      new: `/account/claims/${claim.reference}`,
      other: "/account/policies",
      odd: `/claims/${"-".repeat(36)}`,
    });
  });
});
