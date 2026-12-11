import {
  staffDecideChangeReferralFn,
  staffDecideReferralFn,
  staffListQueueFn,
  staffPreviewChangeReferralFn,
  staffPreviewReferralFn,
} from "../server";
import type { ChangeReferralActions } from "./ChangeReferralPage";
import type { ReferralActions } from "./types";

// The referral pages' server calls (6.11), handed to the shared components by the routes

export const referralActions: ReferralActions = {
  loadMore: (status, product, after, q, type) =>
    staffListQueueFn({ data: { status, product, after, q, type } }),
  preview: (input) => staffPreviewReferralFn({ data: input }),
  decide: (input, idempotencyKey) => staffDecideReferralFn({ data: { input, idempotencyKey } }),
};

/** A referred policy change's calls (6.11b) */
export const changeReferralActions: ChangeReferralActions = {
  preview: (input) => staffPreviewChangeReferralFn({ data: input }),
  decide: (input, idempotencyKey) =>
    staffDecideChangeReferralFn({ data: { input, idempotencyKey } }),
};
