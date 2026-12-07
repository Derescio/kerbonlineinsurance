import { staffDecideReferralFn, staffListReferralsFn, staffPreviewReferralFn } from "../server";
import type { ReferralActions } from "./types";

// The referral pages' server calls (6.11), handed to the shared components by the routes

export const referralActions: ReferralActions = {
  loadMore: (status, product, after, q) =>
    staffListReferralsFn({ data: { status, product, after, q } }),
  preview: (input) => staffPreviewReferralFn({ data: input }),
  decide: (input, idempotencyKey) => staffDecideReferralFn({ data: { input, idempotencyKey } }),
};
