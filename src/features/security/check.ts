import { existsSync, readFileSync } from "node:fs";

import type {
  CatalogueItem,
  Evidence,
  Finding,
  Incident,
  RequirementResult,
  Top10Entry,
} from "./types";

// The integrity checks behind security.test.ts. Each returns plain-English problems, empty when
// the data is honest. Paths resolve from the repo root (the test's working directory).

export interface SecurityData {
  catalogue: readonly CatalogueItem[];
  results: readonly RequirementResult[];
  llm: readonly RequirementResult[];
  findings: readonly Finding[];
  incidents: readonly Incident[];
  top10: readonly Top10Entry[];
  /** ASVS chapter ids (V1 … V17), plus "LLM", whose review is finished */
  reviewedChapters: readonly string[];
  allowFail: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SCANS = "security/scans/";

function checkEvidence(owner: string, evidence: Evidence): string[] {
  if (evidence.kind === "config") {
    return DATE.test(evidence.checked)
      ? []
      : [`${owner}: config evidence needs a YYYY-MM-DD date (${evidence.setting})`];
  }
  if (evidence.kind === "scan") {
    if (!evidence.path.startsWith(SCANS)) {
      return [`${owner}: scan evidence must be under ${SCANS} (${evidence.path})`];
    }
    if (!DATE.test(evidence.date)) return [`${owner}: scan evidence needs a YYYY-MM-DD date`];
    return existsSync(evidence.path) ? [] : [`${owner}: ${evidence.path} doesn't exist`];
  }
  if (!existsSync(evidence.path)) return [`${owner}: ${evidence.path} doesn't exist`];
  return readFileSync(evidence.path, "utf8").includes(evidence.contains)
    ? []
    : [`${owner}: ${evidence.path} doesn't contain "${evidence.contains}"`];
}

function checkResult(
  result: RequirementResult,
  level: number | undefined,
  findings: ReadonlyMap<string, Finding>,
  allowFail: boolean,
): string[] {
  const problems: string[] = [];
  const id = result.id;
  if (!result.note.trim()) problems.push(`${id}: needs a note`);
  if (level === 3 && !result.why?.trim()) problems.push(`${id}: a Level 3 result needs a why`);
  if (level !== undefined && level < 3 && result.why !== undefined) {
    problems.push(`${id}: only Level 3 results take a why`);
  }
  if (result.result === "pass" && result.evidence.length === 0) {
    problems.push(`${id}: pass needs evidence`);
  }
  if (result.result === "fail" && !allowFail) problems.push(`${id}: fail is no longer allowed`);

  const wantsFinding = { fixed: "fixed", accepted: "accepted", fail: "open" } as const;
  if (result.result in wantsFinding) {
    const want = wantsFinding[result.result as keyof typeof wantsFinding];
    if (!result.finding) {
      problems.push(`${id}: ${result.result} needs a finding`);
    } else {
      const finding = findings.get(result.finding);
      if (!finding) problems.push(`${id}: ${result.finding} isn't a finding`);
      else if (finding.status !== want) {
        problems.push(`${id}: ${result.finding} is ${finding.status}, not ${want}`);
      }
    }
  }
  for (const evidence of result.evidence) problems.push(...checkEvidence(id, evidence));
  return problems;
}

export function checkSecurityData(data: SecurityData): string[] {
  const problems: string[] = [];
  const levels = new Map(data.catalogue.map((item) => [item.id, item.level]));
  const findings = new Map(data.findings.map((finding) => [finding.id, finding]));
  const resultIds = new Set<string>();

  for (const result of data.results) {
    if (!levels.has(result.id)) {
      problems.push(`${result.id}: not an ASVS 5.0.0 requirement`);
      continue;
    }
    if (resultIds.has(result.id)) problems.push(`${result.id}: more than one result`);
    resultIds.add(result.id);
    problems.push(...checkResult(result, levels.get(result.id), findings, data.allowFail));
  }

  const reviewed = new Set(data.reviewedChapters);
  for (const item of data.catalogue) {
    if (item.level < 3 && reviewed.has(item.chapter) && !resultIds.has(item.id)) {
      problems.push(`${item.id}: no result`);
    }
  }

  const llmIds = new Set<string>();
  for (const result of data.llm) {
    if (!/^LLM(0[1-9]|10)$/.test(result.id)) problems.push(`${result.id}: not an LLM Top 10 id`);
    if (llmIds.has(result.id)) problems.push(`${result.id}: more than one result`);
    llmIds.add(result.id);
    problems.push(...checkResult(result, undefined, findings, data.allowFail));
  }
  if (reviewed.has("LLM")) {
    for (let n = 1; n <= 10; n++) {
      const id = `LLM${String(n).padStart(2, "0")}`;
      if (!llmIds.has(id)) problems.push(`${id}: no result`);
    }
  }

  const failing = new Set(
    [...data.results, ...data.llm].filter((r) => r.result === "fail").map((r) => r.finding),
  );
  for (const finding of data.findings) {
    if (finding.status === "open" && !failing.has(finding.id)) {
      problems.push(`${finding.id}: open, but no result fails with it`);
    }
    if (finding.status === "accepted" && !(finding.acceptedReason && finding.wouldChange)) {
      problems.push(`${finding.id}: accepted needs acceptedReason and wouldChange`);
    }
    if (finding.status === "fixed" && !finding.fixedIn && !data.allowFail) {
      problems.push(`${finding.id}: fixed needs fixedIn`);
    }
    for (const id of finding.asvs) {
      if (!resultIds.has(id)) problems.push(`${finding.id}: ${id} has no result`);
    }
  }

  for (const incident of data.incidents) {
    for (const evidence of incident.evidence)
      problems.push(...checkEvidence(incident.id, evidence));
  }

  for (const entry of data.top10) {
    for (const id of entry.asvs) {
      if (!resultIds.has(id)) problems.push(`${entry.id}: ${id} has no result`);
    }
  }

  return problems;
}
