import { and, eq } from "drizzle-orm";

import { getDb } from "#/server/db/client";
import { files, reviews } from "#/server/db/schema";
import { getObjectStore } from "#/server/uploads/store";

// A published review's photo at /media/r/:fileId (6.9). Checked against the review on every
// request, so a photo stops being served as soon as its review is taken down; the 5-minute cache
// bounds how long a CDN copy outlives that. Anything else is a bare 404 that says nothing about why.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new Response(null, { status: 404 });

export async function reviewPhotoResponse(
  fileId: string,
  variant: "full" | "thumb",
): Promise<Response> {
  if (!UUID.test(fileId)) return notFound();
  const [file] = await getDb()
    .select({ objectKey: files.objectKey, thumbKey: files.thumbKey, mime: files.mime })
    .from(files)
    .innerJoin(reviews, eq(reviews.id, files.reviewId))
    .where(
      and(
        eq(files.id, fileId),
        eq(files.kind, "review_photo"),
        eq(files.status, "ready"),
        eq(reviews.status, "published"),
      ),
    );
  if (!file) return notFound();
  const key = variant === "thumb" ? file.thumbKey : file.objectKey;
  if (!key) return notFound();

  let object;
  try {
    object = await getObjectStore().getStream(key);
  } catch (error) {
    // Logged without the key; the visitor sees only a missing image
    console.error("review photo: object store read failed", (error as Error).name);
    return notFound();
  }
  if (!object) return notFound();

  const headers = new Headers({
    "Content-Type": file.mime,
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
    "Cache-Control": "public, max-age=300, s-maxage=300",
  });
  if (object.size !== null) headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
}
