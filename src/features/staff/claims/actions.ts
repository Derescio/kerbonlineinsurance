import {
  staffAddClaimNoteFn,
  staffAssignableHandlersFn,
  staffAssignClaimFn,
  staffGetClaimFileUrlFn,
  staffListClaimsFn,
  staffMarkPaidFn,
  staffMoveClaimFn,
  staffReassignClaimFn,
  staffReplyToClaimFn,
  staffSaveSettlementFn,
} from "../server";
import type { ClaimActions } from "./types";

// The claims pages' server calls (6.10), handed to the shared components by the routes

export const claimActions: ClaimActions = {
  loadMore: (owner, status, after) => staffListClaimsFn({ data: { owner, status, after } }),
  assign: (input, idempotencyKey) => staffAssignClaimFn({ data: { input, idempotencyKey } }),
  reassign: (input, idempotencyKey) => staffReassignClaimFn({ data: { input, idempotencyKey } }),
  move: (input, idempotencyKey) => staffMoveClaimFn({ data: { input, idempotencyKey } }),
  saveSettlement: (input, idempotencyKey) =>
    staffSaveSettlementFn({ data: { input, idempotencyKey } }),
  markPaid: (input, idempotencyKey) => staffMarkPaidFn({ data: { input, idempotencyKey } }),
  reply: (input, idempotencyKey) => staffReplyToClaimFn({ data: { input, idempotencyKey } }),
  note: (input, idempotencyKey) => staffAddClaimNoteFn({ data: { input, idempotencyKey } }),
  fileUrl: (fileId) => staffGetClaimFileUrlFn({ data: { fileId } }),
  handlers: () => staffAssignableHandlersFn(),
};
