import { z } from "zod";

import type { ActionResult } from "#/features/kerbie/display";
import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import { todayIso } from "#/features/quote/schemas/dates";
import { formatPounds } from "#/features/rating/money";
import type { WriteResult } from "#/lib/validation";
import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { audit } from "#/server/audit/audit";
import { defineWrite, type DataWrite, type WriteEnvelope } from "#/server/data/define";
import {
  changeOf,
  driverNameOf,
  lockMyKerbieAction,
  policyForOutcome,
  updateKerbieAction,
  type KerbieActionRow,
} from "#/server/data/kerbie-action-rows";
import { latestVersion } from "#/server/data/policy-version-rows";
import type { KerbieActionStatus } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import type { JobDeps } from "#/server/jobs/types";
import { sendChangeEmail } from "#/server/policy-changes/apply";
import { abandonChangeIn, confirmChangeIn, sendForReviewIn } from "#/server/policy-changes/writes";
import type { StripeClient } from "#/server/payments/stripe";

// Confirm or Cancel on Kerbie's confirm card (7.5, decisions 12 to 15). One idempotent write: the
// action, locked, decides what the tap may do; the engine's own confirm, abandon or send-for-review
// runs in the same transaction, so the change and the action's row commit or roll back together.
// It never reads Kerbie's kill switch, quota or caps: Confirm makes no model call (decision 14).

export interface DecideDeps {
  now?: Date;
  stripe?: StripeClient;
  jobs?: JobDeps;
  /** Tests: runs after the engine's confirm, inside the transaction */
  afterConfirm?: () => void;
}

const COULDNT = "We couldn't make this change. Nothing was changed.";

/** What an action that's already been decided says, without changing anything (decision 14, step 2) */
async function decidedResult(tx: Tx, row: KerbieActionRow): Promise<ActionResult> {
  switch (row.status as KerbieActionStatus) {
    case "confirmed": {
      const change = row.changeId ? await changeOf(tx, row.changeId) : null;
      if (change?.status === "applied") return { result: "already_done" };
      if (change?.status === "awaiting_payment") return { result: "awaiting_payment" };
      return { result: "not_made" };
    }
    case "cancelled":
      return { result: "cancelled" };
    case "expired":
      return { result: "expired" };
    case "sent_for_review":
      return { result: "sent" };
    case "refused":
      return { result: "refused", message: COULDNT, priceLine: null };
    case "proposed":
      throw new Error("kerbie: a proposed action isn't decided");
  }
}

/** Frame 23's lines: what was done, and the price now for a monthly payer */
async function doneResult(
  tx: Tx,
  row: KerbieActionRow,
  request: PolicyChangeRequest,
  removedName: string | null,
): Promise<ActionResult> {
  let outcomeLine = "Your policy is updated";
  if (request.kind === "driver_added") {
    outcomeLine = `${request.driver.firstName} ${request.driver.lastName} added to your car policy`;
  } else if (request.kind === "driver_removed") {
    outcomeLine = `${removedName ?? "The driver"} removed from your car policy`;
  } else if (request.kind === "address") {
    outcomeLine = `Your address is now ${request.addressLine1}, ${request.postcode}`;
  } else if (request.kind === "cover") {
    outcomeLine = "Your add-ons are updated";
  }
  const { snapshot } = await latestVersion(tx, row.policyId);
  const monthly = snapshot.money.instalmentPence;
  const priceLine = monthly === null ? null : `Your price is now ${formatPounds(monthly)} a month.`;
  return { result: "done", outcomeLine, priceLine };
}

async function decide(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: DecideDeps = {},
): Promise<WriteResult<ActionResult>> {
  const now = deps.now ?? new Date();
  const today = todayIso(now);
  let emailJobId: number | null = null;
  const write = defineWrite<{ actionId: string; decision: "confirm" | "cancel" }, ActionResult>(
    z.object({ actionId: z.uuid(), decision: z.enum(["confirm", "cancel"]) }),
    { idempotent: { action: "kerbie.action_decide" } },
    async (actor, { actionId, decision }, tx) => {
      if (!actor.customerId) throw new AuthzError("NOT_FOUND");
      // Another customer's action reads exactly as one that doesn't exist (step 1)
      const row = await lockMyKerbieAction(tx, actionId, actor.customerId);
      if (!row) throw new AuthzError("NOT_FOUND");
      if (row.status !== "proposed") return decidedResult(tx, row);

      const settle = async (status: KerbieActionStatus, result: ActionResult, extra = {}) => {
        await updateKerbieAction(tx, row.id, { status, decidedAt: now, ...extra });
        await audit(tx, {
          actor,
          action: "kerbie.action_decided",
          entityId: row.policyId,
          changes: { action_id: row.id, decision, result: result.result },
        });
        return result;
      };

      // Only a priced change is the card's to confirm or drop. Past that (paid for, applied or
      // dropped elsewhere), the tap is told what became of it, and the action stays as it is
      const before = row.changeId ? await changeOf(tx, row.changeId) : null;
      if (before && before.status !== "priced") {
        if (before.status === "applied") return { result: "already_done" };
        if (before.status === "awaiting_payment") return { result: "awaiting_payment" };
        if (decision === "cancel") return settle("cancelled", { result: "cancelled" });
        return settle("refused", { result: "not_made" }, { failureReason: "gone" });
      }
      const drop = async () => {
        if (row.changeId) await abandonChangeIn(tx, actor, row.changeId, { stripe: deps.stripe });
      };

      // Cancel wins over expiry: both drop the priced change
      if (decision === "cancel") {
        await drop();
        return settle("cancelled", { result: "cancelled" });
      }
      // A card from an earlier day: its price was worked out for that day (decision 12)
      if (todayIso(row.createdAt) < today) {
        await drop();
        return settle("expired", { result: "expired" });
      }

      if (!row.changeId) {
        // A change that needs review (decision 11): sent now, on the customer's tap
        const policy = await policyForOutcome(tx, row.policyId);
        const sent = policy
          ? await sendForReviewIn(
              tx,
              actor,
              { reference: policy.reference, change: row.request as PolicyChangeRequest },
              today,
            )
          : null;
        if (sent?.status !== "sent") {
          const message = sent?.status === "refused" ? sent.message : COULDNT;
          return settle(
            "refused",
            { result: "refused", message, priceLine: null },
            { failureReason: "refused" },
          );
        }
        return settle("sent_for_review", { result: "sent" }, { changeId: sent.changeId });
      }

      const request = before?.request as PolicyChangeRequest;
      const removedName =
        request.kind === "driver_removed" ? await driverNameOf(tx, request.driverId) : null;
      const out = await confirmChangeIn(tx, actor, row.changeId, { now, stripe: deps.stripe });
      deps.afterConfirm?.();
      emailJobId = out.emailJobId;
      switch (out.result.status) {
        case "applied":
        case "scheduled":
          return settle("confirmed", await doneResult(tx, row, request, removedName));
        case "pay":
          // The customer did confirm; the payment finishes on the policy page (decision 10)
          return settle("confirmed", {
            result: "pay",
            clientSecret: out.result.clientSecret,
            changeId: row.changeId,
          });
        case "refused":
          return settle(
            "refused",
            {
              result: "refused",
              message: out.result.message,
              priceLine: out.result.priceLine ?? null,
            },
            { failureReason: "refused" },
          );
      }
    },
  );
  const result = await write(actor, raw, ctx);
  // After the commit, so the email never goes for a change that rolled back
  if (result.ok) sendChangeEmail(emailJobId, deps.jobs);
  return result;
}

export const confirmKerbieAction: DataWrite<ActionResult> & typeof decide = Object.assign(
  decide as typeof decide & object,
  { access: "signed_in" as const, kind: "write" as const },
);
