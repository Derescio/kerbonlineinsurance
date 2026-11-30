// Review renewal's refusal lines (6.3e), shared by the server and the dialog

/** After the payment day, the renewal is being (or has been) taken */
export const RENEWAL_LOCKED =
  "We’re taking your renewal payment now, so it can’t be changed. Once your new year starts, you can make changes or cancel from its page.";

/** Nothing to renew: cancelled, lapsed, ending, or a payment owed */
export const RENEWAL_UNAVAILABLE = "Your policy can’t be renewed online right now.";

/** Pay to renew opened when there's nothing to pay */
export const NOTHING_TO_PAY = "There’s no renewal payment to make.";

// Review renewal's words (6.3e, decision 7; Figma 183:4336)

/** "£38.20/mo" or "£458.40/yr" */
export const perLabel = (pounds: string, per: "mo" | "yr") => `${pounds}/${per}`;

export const SAVED_TOAST = "Your renewal is saved.";
export const optedOutToast = (endsOn: string) =>
  `You won’t be renewed. Your cover ends on ${endsOn}.`;
export const sendsPriceOn = (day: string) => `We’ll send next year’s price on ${day}.`;
export const takesOn = (amount: string, day: string) => `We’ll take ${amount} on ${day}`;
export const EMAIL_BEFORE = "We’ll email you 30 days before";
export const coverEndsOn = (day: string) => `Your cover ends on ${day}`;
export const PAYMENT_FAILED_LINE = "We couldn’t take your renewal payment.";
