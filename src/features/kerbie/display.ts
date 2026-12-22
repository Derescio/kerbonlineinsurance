// What Kerbie's tools show under a reply (7.4, decisions 3, 9 and 13). Browser-safe: the server
// builds these, streams each as a `data-kerbie` part, and the panel draws them. The model never
// sees them, so a document link or a review quote is code's, never the model's typing.

export const KERBIE_TOOL_NAMES = [
  "addDriver",
  "changeAddons",
  "changeAddress",
  "getMyClaims",
  "getMyDocuments",
  "getMyPolicies",
  "getReviewSummary",
  "removeDriver",
] as const;
export type KerbieToolName = (typeof KERBIE_TOOL_NAMES)[number];

/** The tools that propose a change on a confirm card (7.5, decision 1) */
export type KerbieActionTool = "addDriver" | "changeAddons" | "changeAddress" | "removeDriver";

/**
 * A confirm card (7.5, decision 9; Figma frames 21 to 30). Every line is code's, from the change the
 * server checked and priced: the model never writes any of it.
 */
// A type, not an interface, so it passes as JSON through the write that records it
export type ActionCard = {
  kind: "action";
  actionId: string;
  tool: KerbieActionTool;
  state: "waiting" | "needs_payment" | "review";
  title: string;
  lines: string[];
  policyLine: string;
  /** The policy's number, for the policy page's links */
  reference: string;
  priceLine: string | null;
  /** The top-up, for needs_payment */
  amountPence: number | null;
};

/** What a tap on the card comes back with (7.5, decision 15) */
export type ActionResult =
  | { result: "done"; outcomeLine: string; priceLine: string | null }
  | { result: "already_done" }
  | { result: "awaiting_payment" }
  | { result: "not_made" }
  | { result: "cancelled" }
  | { result: "expired" }
  | { result: "refused"; message: string; priceLine: string | null }
  | { result: "sent" }
  /** Only the policy page asks for a payment (decision 10); changeId lets it abandon on close */
  | { result: "pay"; clientSecret: string; changeId: string };

/** The card's result, as the panel keeps it in the thread so a reload shows it */
export type ActionDecided = Exclude<ActionResult, { result: "pay" }> & { at: number };

/** "From your policy · KRB-482913 ↗". `ref` lets the panel keep only the chips a reply names */
export interface SourceChip {
  label: string;
  href: string;
  ref: string | null;
}

export interface DocumentRow {
  title: string;
  meta: string;
  href: string;
  filename: string;
}

export interface ReviewQuote {
  stars: number;
  text: string;
  shownAs: string;
  product: "car" | "home";
}

export type KerbieDisplay =
  | { kind: "policies"; chips: SourceChip[] }
  | { kind: "documents"; groups: { title: string; rows: DocumentRow[] }[]; chip: SourceChip }
  | { kind: "claims"; chips: SourceChip[] }
  | {
      kind: "reviews";
      average: number | null;
      count: number;
      quotes: ReviewQuote[];
      link: SourceChip;
    }
  | ActionCard;

/** The data of one `data-kerbie` part; a tool that failed has no display */
export interface KerbieDataPart {
  tool: KerbieToolName;
  display: KerbieDisplay | null;
  /** A confirm card's result once tapped, written by the panel (7.5, decision 9) */
  decided?: ActionDecided;
}
