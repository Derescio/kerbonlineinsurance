import { helpHref } from "#/features/quote/help";

import { DONT_KNOW } from "./prompt";

// What a finished reply says about the turn, in code with no model (7.3, decision 4). The text is
// read here and then dropped: only these two booleans reach ai_usage.

export interface ReplySignals {
  /** Kerbie said the knowledge doesn't cover the question */
  dontKnow: boolean;
  /** The reply sent the customer to contact us */
  handoff: boolean;
}

export function replySignals(text: string): ReplySignals {
  return { dontKnow: text.includes(DONT_KNOW), handoff: text.includes(helpHref) };
}
