import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { files } from "#/server/db/schema";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { truncateAll } from "#/test/db";
import { makeFile, makeReview } from "#/test/factories";

import { reviewPhotoResponse } from "./review-photos";

// A published review's photo at /media/r/:fileId (6.9)

let store: MemoryObjectStore;
afterAll(closeDb);
beforeEach(async () => {
  store = new MemoryObjectStore();
  setObjectStore(store);
  await truncateAll();
});
afterEach(() => setObjectStore(null));

const FULL = new Uint8Array([1, 2, 3, 4, 5]);
const THUMB = new Uint8Array([9, 9]);

async function photo(
  reviewStatus: "published" | "pending" | "rejected" = "published",
  over: Parameters<typeof makeFile>[0] = {},
) {
  const review = await makeReview({
    status: reviewStatus,
    moderationReason: reviewStatus === "rejected" ? "offensive" : null,
  });
  const file = await makeFile({ reviewId: review.id, ...over });
  store.put(file.objectKey, FULL, file.mime);
  if (file.thumbKey) store.put(file.thumbKey, THUMB, file.mime);
  return file;
}

async function expectNotFound(res: Response) {
  expect(res.status).toBe(404);
  expect(await res.text()).toBe("");
}

describe("reviewPhotoResponse", () => {
  it("streams a published review's ready photo with its type, nosniff, inline and the 5-minute cache", async () => {
    const file = await photo();
    const res = await reviewPhotoResponse(file.id, "full");
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/webp",
      "x-content-type-options": "nosniff",
      "content-disposition": "inline",
      "cache-control": "public, max-age=300, s-maxage=300",
      "content-length": "5",
    });
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(FULL);
  });

  it("streams the thumbnail from thumb_key", async () => {
    const file = await photo();
    const res = await reviewPhotoResponse(file.id, "thumb");
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(THUMB);
  });

  it("404s, with no body, for a pending or a rejected review", async () => {
    await expectNotFound(await reviewPhotoResponse((await photo("pending")).id, "full"));
    await expectNotFound(await reviewPhotoResponse((await photo("rejected")).id, "full"));
  });

  it("404s for a claim photo", async () => {
    const file = await makeFile();
    store.put(file.objectKey, FULL, file.mime);
    await expectNotFound(await reviewPhotoResponse(file.id, "full"));
  });

  it("404s for a not-ready file", async () => {
    const file = await photo("published", { status: "pending" });
    await expectNotFound(await reviewPhotoResponse(file.id, "full"));
  });

  it("404s for an unknown id and a non-uuid id", async () => {
    await expectNotFound(await reviewPhotoResponse(randomUUID(), "full"));
    await expectNotFound(await reviewPhotoResponse("../../etc/passwd", "full"));
  });

  it("404s for a thumb with no thumb_key", async () => {
    const file = await photo();
    await getDb().update(files).set({ thumbKey: null }).where(eq(files.id, file.id));
    await expectNotFound(await reviewPhotoResponse(file.id, "thumb"));
  });

  it("404s for a missing object, and when the store fails", async () => {
    const file = await photo();
    await store.delete(file.objectKey);
    await expectNotFound(await reviewPhotoResponse(file.id, "full"));

    const other = await photo();
    store.getStream = async () => {
      throw new Error("R2 is down");
    };
    await expectNotFound(await reviewPhotoResponse(other.id, "full"));
  });
});
