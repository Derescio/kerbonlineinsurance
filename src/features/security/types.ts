// The shapes behind the security review (8.1). See plan/phases/08-launch/01-security-review.md.

export type Level = 1 | 2 | 3;

/** `fixed`: failed in the review and fixed in 8.1b. `fail` is allowed only until 8.1b closes. */
export type Result = "pass" | "fixed" | "accepted" | "not-applicable" | "fail";

export type Service =
  | "github"
  | "vercel"
  | "neon"
  | "cloudflare"
  | "stripe"
  | "resend"
  | "google"
  | "anthropic";

/**
 * What a result rests on. A repo file is named with a short text it must contain (a test's name,
 * a function, a heading), never a line number, so the integrity test notices when it drifts.
 */
export type Evidence =
  | { kind: "test" | "code" | "ci" | "doc"; path: string; contains: string }
  /** A dated scan or run record kept under security/scans/ */
  | { kind: "scan"; path: string; date: string }
  /** A service setting, checked by hand on the date given (YYYY-MM-DD) */
  | { kind: "config"; service: Service; setting: string; checked: string };

export type FindingId = `F-${string}`;

export interface RequirementResult {
  /** An ASVS id such as V6.2.1, or LLM01 to LLM10 */
  id: string;
  result: Result;
  /** One or two plain sentences for the page's reader */
  note: string;
  evidence: Evidence[];
  /** For `fixed`, `accepted` and `fail` */
  finding?: FindingId;
  /** Level 3 only: why this requirement is in scope */
  why?: string;
}

export type Severity = "critical" | "high" | "medium" | "low";

export type Top10Id = "A01" | "A02" | "A03" | "A04" | "A05" | "A06" | "A07" | "A08" | "A09" | "A10";

export type LlmId =
  | "LLM01"
  | "LLM02"
  | "LLM03"
  | "LLM04"
  | "LLM05"
  | "LLM06"
  | "LLM07"
  | "LLM08"
  | "LLM09"
  | "LLM10";

export interface Finding {
  id: FindingId;
  title: string;
  severity: Severity;
  asvs: string[];
  top10: Top10Id[];
  llm: LlmId[];
  status: "open" | "fixed" | "accepted";
  /** YYYY-MM-DD */
  found: string;
  /** The PR that fixed it */
  fixedIn?: string;
  acceptedReason?: string;
  /** What would make us fix it instead, e.g. real customers */
  wouldChange?: string;
}

export interface Incident {
  id: `I-${string}`;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  what: string;
  caught: string;
  contained: string;
  prevented: string;
  evidence: Evidence[];
}

export interface Top10Entry {
  id: Top10Id;
  name: string;
  /** How Kerb handles it, in one line */
  summary: string;
  asvs: string[];
}

export interface CatalogueItem {
  id: string;
  chapter: string;
  chapterName: string;
  section: string;
  sectionName: string;
  description: string;
  level: Level;
}
