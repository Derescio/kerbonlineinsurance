import { createHash, timingSafeEqual } from "node:crypto";

// The 6.13 import endpoint's pipeline key (decision 1). Vercel holds only SHA-256 hashes of the
// plain key (`IMPORTS_PIPELINE_KEY_HASHES`); the plain key lives in Key Vault from 9.2. Every listed
// hash is compared, with no early exit, so the answer takes the same time whichever one matches.

export function hashPipelineKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function isPipelineAuthorized(header: string | null, hashes: readonly string[]): boolean {
  if (hashes.length === 0) return false;
  const bearer = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;
  // A header without the prefix is still hashed and compared, so timing doesn't tell
  const presented = createHash("sha256")
    .update(bearer ?? "")
    .digest();
  let match = false;
  for (const hash of hashes) {
    const expected = Buffer.from(hash, "hex");
    if (expected.length === presented.length && timingSafeEqual(presented, expected)) match = true;
  }
  return match && bearer !== null && bearer.length > 0;
}
