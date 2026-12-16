// What Kerbie's tools show under a reply (7.4, decisions 3, 9 and 13). Browser-safe: the server
// builds these, streams each as a `data-kerbie` part, and the panel draws them. The model never
// sees them, so a document link or a review quote is code's, never the model's typing.

export const KERBIE_TOOL_NAMES = [
  "getMyClaims",
  "getMyDocuments",
  "getMyPolicies",
  "getReviewSummary",
] as const;
export type KerbieToolName = (typeof KERBIE_TOOL_NAMES)[number];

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
    };

/** The data of one `data-kerbie` part; a tool that failed has no display */
export interface KerbieDataPart {
  tool: KerbieToolName;
  display: KerbieDisplay | null;
}
