import { audit } from "#/server/audit/audit";
import type { AuditKeys } from "#/server/audit/chain";
import { getDb } from "#/server/db/client";
import { kerbieSettings } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";

// Kerbie's kill switch (7.2, decisions 12 to 14). The chat and status routes check it first, so
// with it off nothing else runs and no model is called. Fails closed: a missing row or a failed
// read counts as off. A failed read isn't cached, so a database blip lasts one request, not 30 s.

export const KERBIE_SETTINGS_CACHE_MS = 30_000;

let cached: { enabled: boolean; readAt: number } | null = null;

export async function isKerbieEnabled(now: number = Date.now()): Promise<boolean> {
  if (cached && now - cached.readAt < KERBIE_SETTINGS_CACHE_MS) return cached.enabled;
  try {
    const [row] = await getDb()
      .select({ enabled: kerbieSettings.enabled })
      .from(kerbieSettings)
      .limit(1);
    const enabled = row?.enabled ?? false;
    cached = { enabled, readAt: now };
    return enabled;
  } catch {
    cached = null;
    return false;
  }
}

/** For `vp run kerbie:switch`: updates the row and writes the audit row in one transaction */
export async function setKerbieEnabled(
  enabled: boolean,
  by: string,
  keys?: AuditKeys,
): Promise<void> {
  await withTx(getDb(), async (tx) => {
    await tx
      .insert(kerbieSettings)
      .values({ enabled })
      .onConflictDoUpdate({ target: kerbieSettings.id, set: { enabled } });
    await audit(
      tx,
      {
        actor: null,
        action: "kerbie.switched",
        entityId: "kerbie",
        changes: { enabled },
        reason: `Switched by ${by}`,
      },
      keys,
    );
  });
}

export function resetKerbieSettingsCacheForTests(): void {
  cached = null;
}
