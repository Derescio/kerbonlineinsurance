import { audit } from "#/server/audit/audit";
import type { AuditKeys } from "#/server/audit/chain";
import { getDb } from "#/server/db/client";
import { eq } from "drizzle-orm";

import { kerbieSettings } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";

// Kerbie's kill switch (7.2, decisions 12 to 14) and global daily spend cap (7.3, decision 5a).
// The chat and status routes check the switch first, so with it off nothing else runs and no model
// is called. Fails closed: a missing row or a failed read counts as off, with a cap of 0. A failed
// read isn't cached, so a database blip lasts one request, not 30 s.

export const KERBIE_SETTINGS_CACHE_MS = 30_000;

export interface KerbieSettings {
  enabled: boolean;
  /** US micro-dollars a London day, across every guest and customer */
  dailyCapMicros: number;
}

const OFF: KerbieSettings = { enabled: false, dailyCapMicros: 0 };

let cached: { settings: KerbieSettings; readAt: number } | null = null;

export async function getKerbieSettings(now: number = Date.now()): Promise<KerbieSettings> {
  if (cached && now - cached.readAt < KERBIE_SETTINGS_CACHE_MS) return cached.settings;
  try {
    const [row] = await getDb()
      .select({ enabled: kerbieSettings.enabled, dailyCapMicros: kerbieSettings.dailyCapMicros })
      .from(kerbieSettings)
      .limit(1);
    const settings = row ?? OFF;
    cached = { settings, readAt: now };
    return settings;
  } catch {
    cached = null;
    return OFF;
  }
}

export async function isKerbieEnabled(now: number = Date.now()): Promise<boolean> {
  return (await getKerbieSettings(now)).enabled;
}

/** For `vp run kerbie:cap`: sets the global daily cap and writes the audit row in one transaction */
export async function setKerbieDailyCap(
  capMicros: number,
  by: string,
  keys?: AuditKeys,
): Promise<{ before: number; after: number }> {
  if (!Number.isSafeInteger(capMicros) || capMicros <= 0) {
    throw new Error("The daily cap must be a positive whole number of micro-dollars");
  }
  return withTx(getDb(), async (tx) => {
    const [row] = await tx
      .select({ dailyCapMicros: kerbieSettings.dailyCapMicros })
      .from(kerbieSettings)
      .where(eq(kerbieSettings.id, true))
      .for("update");
    if (!row) throw new Error("kerbie_settings has no row: run the migrations");
    const before = row.dailyCapMicros;
    await tx
      .update(kerbieSettings)
      .set({ dailyCapMicros: capMicros })
      .where(eq(kerbieSettings.id, true));
    await audit(
      tx,
      {
        actor: null,
        action: "kerbie.cap_changed",
        entityId: "kerbie",
        changes: { dailyCapMicros: { before, after: capMicros } },
        reason: `Changed by ${by}`,
      },
      keys,
    );
    return { before, after: capMicros };
  });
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
