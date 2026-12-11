import type { Tx } from "#/server/db/tx";
import { notifications } from "#/server/db/schema";

// The bell's notification rows (6.6, decision 15), written in the caller's transaction so a
// rolled-back change leaves none. A row helper beside job-rows.ts, not a protected write. It only inserts: email and SMS stay with the 4.11 jobs. 6.10's handler
// actions reuse it for claim.updated, claim.message and claim.paid.

export interface NewNotification {
  userId: string;
  /** `area.verb`, e.g. claim.received */
  type: string;
  title: string;
  body: string;
  /** An in-app path only (the table refuses anything else) */
  linkPath: string;
}

export async function notify(tx: Tx, n: NewNotification): Promise<void> {
  await tx.insert(notifications).values(n);
}

/** A sent claim's page, where its notifications lead */
export const claimPagePath = (reference: string) => `/account/claims/${reference}`;
