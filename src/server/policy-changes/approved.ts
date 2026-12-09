import { confirmBy } from "#/server/data/change-referral-rows";
import {
  clearApprovals,
  insertApprovals,
  liveApprovals,
  makeLive,
  pendingApprovals,
  stillApplies,
  syncLoading,
} from "#/server/data/policy-approval-rows";
import {
  approvalDecisionOf,
  lockPolicyChange,
  newestNamedDriverId,
  updatePolicyChange,
  waitingChangeFor,
  type StoredPolicy,
} from "#/server/data/policy-change-rows";
import type { Tx } from "#/server/db/tx";

import { subjectsWith, type Underwriting } from "./price";
import type { ResolvedChange } from "./resolve";

// An approved referral on its way to the policy (6.11b, decisions 10 and 14): what it prices with,
// and what applying it does to the policy's approvals and loading.

/**
 * The handler's pending approvals and loading, to price the change they approved; undefined for an
 * ordinary change. "gone" when the approval no longer stands: withdrawn, expired or used up since
 * the change was priced (checkpoint review 2), so nothing is applied on it. Locks the approved row.
 */
export async function underwritingFor(
  tx: Tx,
  approvedChangeId: string | null,
  policy: { endsOn: string },
  today: string,
): Promise<Underwriting | "gone" | undefined> {
  if (!approvedChangeId) return undefined;
  const approved = await lockPolicyChange(tx, approvedChangeId);
  const decision = await approvalDecisionOf(tx, approvedChangeId);
  if (
    approved?.status !== "approved" ||
    !decision ||
    confirmBy(decision.createdAt, policy.endsOn) < today
  ) {
    return "gone";
  }
  return {
    pending: await pendingApprovals(tx, approvedChangeId),
    loadingPercent: decision.loadingPercent,
  };
}

/**
 * After a change's rows are written and before its version is (the version records the loading):
 * an approved change's pending approvals go live, a driver it added takes the place of "new", any
 * live approval whose subject the change removed is cleared, and the loading follows.
 */
export async function applyApprovals(
  tx: Tx,
  input: {
    stored: StoredPolicy;
    change: ResolvedChange;
    changeId: string;
    approvedChangeId: string | null;
    today: string;
    now: Date;
  },
): Promise<void> {
  const { stored, change, changeId, approvedChangeId, today, now } = input;
  const subjects = subjectsWith(stored, today, change);
  const gone = (await liveApprovals(tx, stored.policy.id)).filter(
    (a) => !stillApplies(a, subjects),
  );
  await clearApprovals(
    tx,
    gone.map((a) => a.id),
    changeId,
    now,
  );

  if (approvedChangeId) {
    const pending = await pendingApprovals(tx, approvedChangeId);
    const forNew = pending.filter((a) => a.subject === "driver" && a.driverId === null);
    if (forNew.length > 0) {
      const driverId = await newestNamedDriverId(tx, stored.policy.quoteItemId);
      if (!driverId) throw new Error(`applyApprovals: no driver added by ${changeId}`);
      // The placeholder can't be re-keyed (the 0037 guard): a live copy on the driver's row
      // replaces it, and the placeholder is cleared
      for (const a of forNew) {
        const copy = {
          reasonCode: a.reasonCode,
          subject: a.subject,
          subjectKey: driverId,
          driverId,
          approvedFigure: a.approvedFigure,
        };
        await insertApprovals(tx, stored.policy.id, [copy], {
          decisionId: a.underwritingDecisionId,
          loadingPercent: a.loadingPercent,
          sourceChangeId: approvedChangeId,
          liveFrom: now,
          createdAt: a.createdAt,
        });
      }
      await clearApprovals(
        tx,
        forNew.map((a) => a.id),
        changeId,
        now,
      );
    }
    await makeLive(tx, approvedChangeId, now);
    await updatePolicyChange(tx, approvedChangeId, {
      status: "applied",
      toVersion: stored.policy.version + 1,
      appliedAt: now,
    });
  }
  await syncLoading(tx, stored.policy.id);
}

/** An approved change not confirmed in time is abandoned (decision 10); returns whether it was */
export async function expireApproval(
  tx: Tx,
  stored: StoredPolicy,
  today: string,
): Promise<boolean> {
  const waiting = await waitingChangeFor(tx, stored.policy.id);
  if (!waiting || waiting.status !== "approved") return false;
  const decision = await approvalDecisionOf(tx, waiting.id);
  if (decision && confirmBy(decision.createdAt, stored.policy.endsOn) >= today) return false;
  await updatePolicyChange(tx, waiting.id, { status: "abandoned", failureReason: "expired" });
  return true;
}
