import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { importBatches, importPulls } from "#/server/db/schema";
import { DATASETS } from "#/server/imports/datasets";
import { hashPipelineKey } from "#/server/imports/pipeline-auth";
import { truncateAll } from "#/test/db";
import { makeImportBatch, makeImportRows, makeStaff } from "#/test/factories";

import { Route as RowsRoute } from "./$dataset";
import { Route as WithdrawalsRoute } from "./withdrawals";

// The 6.13 import endpoint (phase.md's integration row): the key, paging through `next` with no
// gaps or duplicates, `since` and its overlap, withdrawals, collected_at, the rate limit and the log.

const KEY = "pipeline-key-for-the-integration-tests";
const ORIGIN = "http://localhost:3000/api/data/v1/imports";

type Handler = (ctx: { request: Request; params?: Record<string, string> }) => Promise<Response>;
const handlersOf = (route: unknown) =>
  (route as { options: { server: { handlers: Record<string, Handler | undefined> } } }).options
    .server.handlers;
const rows = handlersOf(RowsRoute);
const withdrawals = handlersOf(WithdrawalsRoute);

interface Page {
  rows: Record<string, unknown>[];
  next: string | null;
  watermark: string | null;
}

/** GET a URL of the endpoint, routed as the router would, with the key unless told otherwise */
function get(url: string, authorization: string | null = `Bearer ${KEY}`): Promise<Response> {
  const request = new Request(url, { headers: authorization ? { authorization } : {} });
  const path = new URL(url).pathname.replace("/api/data/v1/imports/", "");
  return path === "withdrawals"
    ? withdrawals.GET!({ request })
    : rows.GET!({ request, params: { dataset: path } });
}

/** Follows `next` to the end; every page must be a 200 */
async function pullAll(url: string): Promise<Page[]> {
  const pages: Page[] = [];
  let next: string | null = url;
  while (next) {
    const response = await get(next);
    expect(response.status).toBe(200);
    const page = (await response.json()) as Page;
    pages.push(page);
    next = page.next;
    expect(pages.length).toBeLessThan(50);
  }
  return pages;
}

const db = () => getDb();

afterAll(closeDb);
beforeEach(async () => {
  vi.stubEnv("IMPORTS_PIPELINE_KEY_HASHES", hashPipelineKey(KEY));
  await truncateAll();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function supersede(batchId: string) {
  const replacement = await makeImportBatch({ period: "2026-01" });
  await db()
    .update(importBatches)
    .set({ status: "superseded", supersededBy: replacement.id })
    .where(eq(importBatches.id, batchId));
}

describe("the pipeline key", () => {
  it("refuses no key or a wrong key with 401 and WWW-Authenticate, and doesn't log it", async () => {
    for (const authorization of [null, "Bearer wrong", KEY, `Bearer ${KEY}x`]) {
      for (const url of [`${ORIGIN}/marketing_spend`, `${ORIGIN}/withdrawals`]) {
        const response = await get(url, authorization);
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toBe("Bearer");
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual({ error: "unauthorized" });
      }
    }
    expect(await db().select().from(importPulls)).toEqual([]);
  });

  it("refuses everything when the key env is unset", async () => {
    vi.stubEnv("IMPORTS_PIPELINE_KEY_HASHES", "");
    expect((await get(`${ORIGIN}/withdrawals`)).status).toBe(401);
  });

  it("isn't routed for POST", () => {
    expect(rows.POST).toBeUndefined();
    expect(withdrawals.POST).toBeUndefined();
  });
});

describe("requests", () => {
  it("answers 404 to an unknown dataset", async () => {
    const response = await get(`${ORIGIN}/marketing-spend`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "unknown_dataset" });
  });

  it("answers 400 to one feed's cursor on the other, and logs it (checkpoint review)", async () => {
    const rowsCursor = Buffer.from(
      JSON.stringify({ t: "2026-12-01T00:00:00.000000Z", i: 5, w: null }),
    ).toString("base64url");
    const batchCursor = Buffer.from(
      JSON.stringify({
        t: "2026-12-01T00:00:00.000000Z",
        i: "0193a0c4-0000-7000-8000-000000000001",
        w: null,
      }),
    ).toString("base64url");
    expect((await get(`${ORIGIN}/withdrawals?cursor=${rowsCursor}`)).status).toBe(400);
    expect((await get(`${ORIGIN}/marketing_spend?cursor=${batchCursor}`)).status).toBe(400);
    expect((await db().select().from(importPulls)).map((p) => p.status)).toEqual([400, 400]);
  });

  it("answers 400 to a bad limit or since", async () => {
    for (const query of ["?limit=0", "?limit=5001", "?since=2026-12-01", "?cursor=x"]) {
      const response = await get(`${ORIGIN}/marketing_spend${query}`);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "bad_request" });
    }
  });
});

describe("rows", () => {
  it("paging a batch at limit 2 serves every row once", async () => {
    const five = await makeImportBatch({ rowCount: 5 });
    await makeImportRows(five.id, 5);
    const three = await makeImportBatch({ rowCount: 3, period: "2026-10" });
    await makeImportRows(three.id, 3);

    const pages = await pullAll(`${ORIGIN}/marketing_spend?limit=2`);
    const served = pages.flatMap((p) => p.rows);
    expect(pages).toHaveLength(4);
    expect(served.map((r) => r._row_id)).toHaveLength(8);
    expect(new Set(served.map((r) => r._row_id)).size).toBe(8);
    expect(Object.keys(served[0]!)).toEqual([
      ...DATASETS.marketing_spend.columns,
      "_row_id",
      "_batch_id",
      "_period",
      "_row_number",
      "_updated_at",
    ]);
    expect(pages.slice(0, -1).map((p) => p.watermark)).toEqual([null, null, null]);
    const newest = served
      .map((r) => r._updated_at as string)
      .sort()
      .at(-1);
    expect(pages.at(-1)!.watermark).toBe(newest);
    expect(new URL(pages[0]!.next!).searchParams.get("limit")).toBe("2");
  });

  it("since returns only newer rows, and rows inside the overlap", async () => {
    const since = new Date("2026-12-01T02:00:00Z");
    const minutes = (m: number) => new Date(since.getTime() + m * 60_000);
    const batch = await makeImportBatch({ rowCount: 3 });
    const offsets = [-10, -2, 1];
    await makeImportRows(batch.id, 3, { updatedAt: (i) => minutes(offsets[i]!) });

    const [page] = await pullAll(`${ORIGIN}/marketing_spend?since=${since.toISOString()}`);
    expect(page!.rows.map((r) => r._row_number)).toEqual([3, 4]);
    expect(page!.watermark).toBe("2026-12-01T02:01:00.000000Z");
  });

  it("a quiet run echoes since as the watermark", async () => {
    const batch = await makeImportBatch({ rowCount: 1 });
    await makeImportRows(batch.id, 1, { updatedAt: () => new Date("2026-11-01T00:00:00Z") });
    const pages = await pullAll(`${ORIGIN}/marketing_spend?since=2026-12-01T02:00:00Z`);
    expect(pages).toEqual([{ rows: [], next: null, watermark: "2026-12-01T02:00:00Z" }]);
    const none = await pullAll(`${ORIGIN}/email_campaigns`);
    expect(none).toEqual([{ rows: [], next: null, watermark: null }]);
  });

  it("a batch replaced mid-run drops out and shows in withdrawals", async () => {
    const batch = await makeImportBatch({ rowCount: 4 });
    await makeImportRows(batch.id, 4);
    const gone = await makeImportBatch({ rowCount: 1, period: "2026-09" });
    await makeImportRows(gone.id, 1);
    const staff = await makeStaff({ roles: ["data_uploader"] });
    await db()
      .update(importBatches)
      .set({ status: "withdrawn", withdrawnBy: staff.userId, withdrawnAt: new Date() })
      .where(eq(importBatches.id, gone.id));

    const first = (await (await get(`${ORIGIN}/marketing_spend?limit=2`)).json()) as Page;
    expect(first.rows.map((r) => r._batch_id)).toEqual([batch.id, batch.id]);
    await supersede(batch.id);
    const second = (await (await get(first.next!)).json()) as Page;
    expect(second.rows).toEqual([]);
    expect(second.next).toBeNull();
    expect(second.watermark).toBe(first.rows[1]!._updated_at);

    const [page] = await pullAll(`${ORIGIN}/withdrawals?limit=1000`);
    expect(page!.rows.map((w) => [w.batch_id, w.status])).toEqual([
      [gone.id, "withdrawn"],
      [batch.id, "superseded"],
    ]);
    expect(Object.keys(page!.rows[0]!)).toEqual([
      "batch_id",
      "dataset",
      "period",
      "status",
      "changed_at",
    ]);
  });

  it("withdrawals pages through batches sharing a time", async () => {
    const ids: string[] = [];
    for (const period of ["2026-06", "2026-07", "2026-08"]) {
      const batch = await makeImportBatch({ period });
      ids.push(batch.id);
    }
    const replacement = await makeImportBatch({ period: "2026-01" });
    await db()
      .update(importBatches)
      .set({ status: "superseded", supersededBy: replacement.id })
      .where(sql`${importBatches.id} in ${ids}`);
    const pages = await pullAll(`${ORIGIN}/withdrawals?limit=1`);
    expect(pages.flatMap((p) => p.rows.map((w) => w.batch_id)).sort()).toEqual([...ids].sort());
  });

  it("collected_at is set by the page with the last row", async () => {
    const batch = await makeImportBatch({ rowCount: 3 });
    await makeImportRows(batch.id, 3);
    const collected = async () =>
      (await db().select().from(importBatches).where(eq(importBatches.id, batch.id)))[0]!
        .collectedAt;

    const first = (await (await get(`${ORIGIN}/marketing_spend?limit=2`)).json()) as Page;
    expect(await collected()).toBeNull();
    await get(first.next!);
    expect(await collected()).not.toBeNull();
  });
});

describe("the rate limit and the log", () => {
  it("the 601st request in the hour gets 429 with Retry-After", async () => {
    await db().execute(sql`
      insert into rate_limits (key, window_start, count)
      values ('imports.pull:pipeline', date_bin('1 hour', now(), 'epoch'::timestamptz), 600)
    `);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await get(`${ORIGIN}/withdrawals`);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("3600");
    expect(await response.json()).toEqual({ error: "rate_limited" });
  });

  it("each request past the key writes one import_pulls row with its status", async () => {
    const batch = await makeImportBatch({ rowCount: 2 });
    await makeImportRows(batch.id, 2);
    await get(`${ORIGIN}/marketing_spend?since=2026-01-01T00:00:00Z`);
    await get(`${ORIGIN}/withdrawals?limit=0`);
    await get(`${ORIGIN}/withdrawals`, "Bearer wrong");

    const pulls = await db().select().from(importPulls).orderBy(importPulls.id);
    expect(pulls.map((p) => [p.route, p.dataset, p.status, p.rowCount])).toEqual([
      ["rows", "marketing_spend", 200, 2],
      ["withdrawals", null, 400, 0],
    ]);
    expect(pulls[0]!.since).toEqual(new Date("2026-01-01T00:00:00Z"));
    expect(pulls[0]!.cursorAt).toBeNull();
  });
});
