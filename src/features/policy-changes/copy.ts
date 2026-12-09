import { formatPounds } from "#/features/rating/money";

// The words a policy change's refusals and outcomes use (6.3b), shared by the server and dialogs

export const CANT_CHANGE_ONLINE = "We can't make this change online.";
export const PRICE_CHANGED = "The price has changed";
export const CHANGE_WAITING =
  "You have a change waiting for payment. Finish paying for it or cancel it first.";
export const CHANGE_GONE = "This change can't be confirmed any more. Please start again.";
export const POLICY_UPDATED = "Your policy's been updated";
export const REFUNDED_AFTER_CHANGE =
  "Your policy changed while you were paying, so we've refunded you. Please try again.";
export const APPLIES_FROM_TODAY = "The change applies from today. There's no admin fee.";

export const homeWarning = (addressLine1: string) =>
  `Your home insurance isn't changed. It still covers ${addressLine1}.`;

// Cancelling (6.3d, decision 14): a monthly policy with a payment owed pays it first
export const OWED_BEFORE_CANCEL =
  "You have a payment due. Pay it in Manage payments, then you can cancel.";

export const CANCEL_CAR_WARNING_TITLE = "Driving without insurance is illegal";
export const CANCEL_CAR_WARNING =
  "Make sure you have new cover from the day this ends, or that the car is declared off the road (SORN).";
export const CANCEL_HOME_NOTE =
  "Your home won't be insured from the day after this. If you're moving, you'll need cover for your new home.";
export const KEPT_TOAST = "Your policy will carry on.";
export const scheduledToast = (day: string) => `Your policy will end on ${day}.`;
export const cancelledToast = (refundPence: number) =>
  refundPence > 0
    ? `Your policy is cancelled. We've refunded ${formatPounds(refundPence)}.`
    : "Your policy is cancelled.";
export const endsLine = (day: string) =>
  `Your policy ends on ${day}. Keep your policy to make changes.`;

// Referred changes (6.11b, decisions 1 to 5)
export const NEEDS_REVIEW = "We need to check this change before we can make it.";
export const ONE_WAITING = "You already have a change waiting for review.";
export const SENT_FOR_REVIEW = "Your change has been sent for review";
export const APPROVAL_EXPIRED =
  "This approval has expired. Please make the change again and send it for review.";
export const STALE_NOTICE =
  "Your change for review was withdrawn because your policy changed. Please send it again.";
