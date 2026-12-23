import { ASVS } from "./catalogue";
import { ASVS_RESULTS } from "./results/index";

// The numbers at the top of the /security page

export interface SecuritySummary {
  /** Levels 1 and 2, plus the Level 3 requirements with a result */
  inScope: number;
  pass: number;
  fixed: number;
  accepted: number;
  notApplicable: number;
  fail: number;
  /** In scope but not yet reviewed (zero once 8.1a is done) */
  unrecorded: number;
  /** Level 3 requirements outside the chosen scope */
  leftOut: number;
}

export function summarise(): SecuritySummary {
  const recorded = new Map(ASVS_RESULTS.map((result) => [result.id, result.result]));
  const inScope = ASVS.filter((item) => item.level < 3 || recorded.has(item.id));
  const count = (result: string) => ASVS_RESULTS.filter((r) => r.result === result).length;
  return {
    inScope: inScope.length,
    pass: count("pass"),
    fixed: count("fixed"),
    accepted: count("accepted"),
    notApplicable: count("not-applicable"),
    fail: count("fail"),
    unrecorded: inScope.filter((item) => !recorded.has(item.id)).length,
    leftOut: ASVS.length - inScope.length,
  };
}
