// Review renewal's refusal lines (6.3e), shared by the server and the dialog

/** After the payment day, the renewal is being (or has been) taken */
export const RENEWAL_LOCKED =
  "We’re taking your renewal payment now, so it can’t be changed. Once your new year starts, you can make changes or cancel from its page.";

/** Nothing to renew: cancelled, lapsed, ending, or a payment owed */
export const RENEWAL_UNAVAILABLE = "Your policy can’t be renewed online right now.";

/** Pay to renew opened when there's nothing to pay */
export const NOTHING_TO_PAY = "There’s no renewal payment to make.";
