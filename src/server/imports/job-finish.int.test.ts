import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { JobRow } from "#/server/data/job-rows";
import { closeDb, getDb } from "#/server/db/client";
import { importBatches, importUploads } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeFile, makeImportUpload, makeStaff } from "#/test/factories";
import { importWorkbook } from "#/test/imports";

import { COULDNT_CHECK, importsCheckHandler } from "./job";

// Storing a checked file can fail for a moment (a lock wait behind another check of the same
// month, a statement timeout): the job tries once more, then rejects the upload rather than
// leaving it checking until the runner's retry hours later (6.12, checkpoint review 1).

const failures = vi.hoisted(() => ({ left: 0 }));

vi.mock("#/server/data/import-rows", async (original) => {
  const real = await original<typeof import("#/server/data/import-rows")>();
  return {
    ...real,
    storeAccepted: async (...args: Parameters<typeof real.storeAccepted>) => {
      if (failures.left > 0) {
        failures.left--;
        throw new Error("canceling statement due to lock timeout");
      }
      return real.storeAccepted(...args);
    },
  };
});

let store: MemoryObjectStore;

async function checking() {
  const staff = await makeStaff({ roles: ["data_uploader"] });
  const file = await makeFile({ kind: "data_import", ownerUserId: staff.userId });
  store.put(file.objectKey, await importWorkbook(), file.mime);
  return makeImportUpload({ uploadedBy: staff.userId, fileId: file.id });
}

function run(uploadId: string) {
  const job = { id: 1, type: "imports.check", payload: { uploadId } } as unknown as JobRow;
  return importsCheckHandler(job, { db: getDb(), now: new Date() });
}

const uploadRow = async (id: string) =>
  (await getDb().select().from(importUploads).where(eq(importUploads.id, id)))[0]!;

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
  store = new MemoryObjectStore();
  setObjectStore(store);
});
afterEach(() => {
  failures.left = 0;
  setObjectStore(null);
  vi.unstubAllEnvs();
});

describe("storing a checked file", () => {
  it("tries once more when storing fails for a moment", async () => {
    const upload = await checking();
    failures.left = 1;
    expect(await run(upload.id)).toBeUndefined();
    expect((await uploadRow(upload.id)).status).toBe("accepted");
    expect(await getDb().select().from(importBatches)).toHaveLength(3);
  });

  it("rejects the upload as couldn’t check when storing keeps failing", async () => {
    const upload = await checking();
    failures.left = 2;
    expect(await run(upload.id)).toEqual({ skipped: "check failed" });
    expect(await uploadRow(upload.id)).toMatchObject({
      status: "rejected",
      errors: [{ sheet: null, row: null, column: null, message: COULDNT_CHECK }],
    });
    expect(await getDb().select().from(importBatches)).toEqual([]);
  });
});

describe("the store's waits", () => {
  it("lets the month's lock wait 30 s without the 10 s statement limit cutting it short", async () => {
    const upload = await checking();
    const { storeAccepted: store } = await vi.importActual<
      typeof import("#/server/data/import-rows")
    >("#/server/data/import-rows");
    const settings = await withTx(getDb(), async (tx) => {
      await store(tx, upload, [], new Date());
      const { rows } = await tx.execute<{ lock: string; statement: string }>(
        sql`select current_setting('lock_timeout') as lock, current_setting('statement_timeout') as statement`,
      );
      return rows[0]!;
    });
    expect(settings).toEqual({ lock: "30s", statement: "1min" });
  });
});
