import { describe, expect, it } from "vite-plus/test";

import { ASVS, LLM_TOP10 } from "./catalogue";
import { checkSecurityData, type SecurityData } from "./check";
import { FINDINGS } from "./findings";
import { INCIDENTS } from "./incidents";
import { LLM_RESULTS } from "./llm";
import { ALLOW_FAIL, ASVS_RESULTS, REVIEWED_CHAPTERS } from "./results/index";
import { summarise } from "./summary";
import { TOP10 } from "./top10";
import type { Finding, RequirementResult } from "./types";

// The ASVS results are the evidence behind the /security page (8.1, plan/phases/08-launch/
// 01-security-review.md). These checks keep them honest: every id is real, every in-scope
// requirement has one result, and every evidence path exists and still says what it claims.

const real: SecurityData = {
  catalogue: ASVS,
  results: ASVS_RESULTS,
  llm: LLM_RESULTS,
  findings: FINDINGS,
  incidents: INCIDENTS,
  top10: TOP10,
  reviewedChapters: REVIEWED_CHAPTERS,
  allowFail: ALLOW_FAIL,
};

// A small fixture world: chapter V17 reviewed, using the real catalogue
const v17 = ASVS.filter((item) => item.chapter === "V17");
const v17Core = v17.filter((item) => item.level < 3);
const v17Level3 = v17.find((item) => item.level === 3)!;

const na = (id: string): RequirementResult => ({
  id,
  result: "not-applicable",
  note: "Kerb has no WebRTC.",
  evidence: [],
});

function world(overrides: Partial<SecurityData> = {}): SecurityData {
  return {
    catalogue: ASVS,
    results: v17Core.map((item) => na(item.id)),
    llm: [],
    findings: [],
    incidents: [],
    top10: [],
    reviewedChapters: ["V17"],
    allowFail: true,
    ...overrides,
  };
}

const finding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "F-001",
  title: "Something",
  severity: "low",
  asvs: [v17Core[0].id],
  top10: ["A02"],
  llm: [],
  status: "open",
  found: "2026-12-23",
  ...overrides,
});

const withFirst = (result: Partial<RequirementResult>) =>
  v17Core.map((item, index) => (index === 0 ? { ...na(item.id), ...result } : na(item.id)));

describe("the catalogue", () => {
  it("has 345 requirements: 70, 183 and 92 at Levels 1 to 3", () => {
    expect(ASVS).toHaveLength(345);
    expect(ASVS.filter((item) => item.level === 1)).toHaveLength(70);
    expect(ASVS.filter((item) => item.level === 2)).toHaveLength(183);
    expect(ASVS.filter((item) => item.level === 3)).toHaveLength(92);
  });

  it("names the ten LLM risks", () => {
    expect(LLM_TOP10.map((risk) => risk.id)).toEqual([
      "LLM01",
      "LLM02",
      "LLM03",
      "LLM04",
      "LLM05",
      "LLM06",
      "LLM07",
      "LLM08",
      "LLM09",
      "LLM10",
    ]);
  });
});

describe("checkSecurityData", () => {
  it("accepts the fixture world", () => {
    expect(checkSecurityData(world())).toEqual([]);
  });

  it("rejects a result whose id isn't in the catalogue", () => {
    const problems = checkSecurityData(world({ results: [...world().results, na("V99.1.1")] }));
    expect(problems.join("\n")).toContain("V99.1.1");
  });

  it("rejects two results for one id", () => {
    const problems = checkSecurityData(world({ results: [...world().results, na(v17Core[0].id)] }));
    expect(problems.join("\n")).toContain(`${v17Core[0].id}: more than one result`);
  });

  it("requires every Level 1 and 2 id in a reviewed chapter to have a result", () => {
    const problems = checkSecurityData(world({ results: world().results.slice(1) }));
    expect(problems.join("\n")).toContain(`${v17Core[0].id}: no result`);
  });

  it("doesn't require results in chapters not yet reviewed", () => {
    expect(checkSecurityData(world({ results: [], reviewedChapters: [] }))).toEqual([]);
  });

  it("requires a why on a Level 3 result, and none on Level 1 or 2", () => {
    const noWhy = checkSecurityData(world({ results: [...world().results, na(v17Level3.id)] }));
    expect(noWhy.join("\n")).toContain(`${v17Level3.id}: a Level 3 result needs a why`);
    const why = checkSecurityData(world({ results: withFirst({ why: "Because." }) }));
    expect(why.join("\n")).toContain(`${v17Core[0].id}: only Level 3 results take a why`);
  });

  it("requires evidence on pass, and a finding on fixed and accepted", () => {
    const pass = checkSecurityData(world({ results: withFirst({ result: "pass" }) }));
    expect(pass.join("\n")).toContain(`${v17Core[0].id}: pass needs evidence`);
    const fixed = checkSecurityData(world({ results: withFirst({ result: "fixed" }) }));
    expect(fixed.join("\n")).toContain(`${v17Core[0].id}: fixed needs a finding`);
  });

  it("requires a note on every result", () => {
    const problems = checkSecurityData(world({ results: withFirst({ note: " " }) }));
    expect(problems.join("\n")).toContain(`${v17Core[0].id}: needs a note`);
  });

  it("rejects fail when fail isn't allowed", () => {
    const results = withFirst({ result: "fail", finding: "F-001" });
    expect(checkSecurityData(world({ results, findings: [finding()] }))).toEqual([]);
    const problems = checkSecurityData(world({ results, findings: [finding()], allowFail: false }));
    expect(problems.join("\n")).toContain(`${v17Core[0].id}: fail is no longer allowed`);
  });

  it("names the result and the path when an evidence file is missing", () => {
    const results = withFirst({
      result: "pass",
      evidence: [{ kind: "code", path: "src/nope.ts", contains: "x" }],
    });
    const problems = checkSecurityData(world({ results }));
    expect(problems.join("\n")).toContain(`${v17Core[0].id}: src/nope.ts doesn't exist`);
  });

  it("names the result and the text when an evidence file no longer says it", () => {
    const results = withFirst({
      result: "pass",
      evidence: [{ kind: "test", path: "package.json", contains: "no-such-text-here" }],
    });
    const problems = checkSecurityData(world({ results }));
    expect(problems.join("\n")).toContain(
      `${v17Core[0].id}: package.json doesn't contain "no-such-text-here"`,
    );
  });

  it("keeps scan evidence under security/scans/ and requires it to exist", () => {
    const outside = withFirst({
      result: "pass",
      evidence: [{ kind: "scan", path: "package.json", date: "2026-12-23" }],
    });
    expect(checkSecurityData(world({ results: outside })).join("\n")).toContain(
      "scan evidence must be under security/scans/",
    );
    const missing = withFirst({
      result: "pass",
      evidence: [{ kind: "scan", path: "security/scans/nope.txt", date: "2026-12-23" }],
    });
    expect(checkSecurityData(world({ results: missing })).join("\n")).toContain(
      "security/scans/nope.txt doesn't exist",
    );
  });

  it("needs a YYYY-MM-DD checked date on config evidence", () => {
    const results = withFirst({
      result: "pass",
      evidence: [
        { kind: "config", service: "github", setting: "Push protection", checked: "today" },
      ],
    });
    expect(checkSecurityData(world({ results })).join("\n")).toContain(
      `${v17Core[0].id}: config evidence needs a YYYY-MM-DD date`,
    );
  });

  it("keeps results and findings consistent", () => {
    const fixedOpen = checkSecurityData(
      world({ results: withFirst({ result: "fixed", finding: "F-001" }), findings: [finding()] }),
    );
    expect(fixedOpen.join("\n")).toContain(`${v17Core[0].id}: F-001 is open, not fixed`);

    const acceptedBare = checkSecurityData(
      world({
        results: withFirst({ result: "accepted", finding: "F-001" }),
        findings: [finding({ status: "accepted" })],
      }),
    );
    expect(acceptedBare.join("\n")).toContain(
      "F-001: accepted needs acceptedReason and wouldChange",
    );

    const unknown = checkSecurityData(
      world({ results: withFirst({ result: "fixed", finding: "F-009" }) }),
    );
    expect(unknown.join("\n")).toContain(`${v17Core[0].id}: F-009 isn't a finding`);

    const orphan = checkSecurityData(world({ findings: [finding()] }));
    expect(orphan.join("\n")).toContain("F-001: open, but no result fails with it");
  });

  it("requires every finding's ASVS ids to be in scope", () => {
    const problems = checkSecurityData(
      world({ findings: [finding({ asvs: [v17Level3.id], status: "fixed" })] }),
    );
    expect(problems.join("\n")).toContain(`F-001: ${v17Level3.id} has no result`);
  });

  it("requires every Top 10 ASVS id to have a result", () => {
    const problems = checkSecurityData(
      world({
        top10: [{ id: "A01", name: "Broken Access Control", summary: "x", asvs: ["V8.1.1"] }],
      }),
    );
    expect(problems.join("\n")).toContain("A01: V8.1.1 has no result");
  });

  it("covers LLM01 to LLM10 exactly once, once LLM is reviewed", () => {
    const llm = LLM_TOP10.slice(1).map((risk) => na(risk.id));
    const problems = checkSecurityData(world({ llm, reviewedChapters: ["V17", "LLM"] }));
    expect(problems.join("\n")).toContain("LLM01: no result");
    expect(checkSecurityData(world({ llm: [] }))).toEqual([]);
  });
});

describe("the recorded results", () => {
  it("cover every ASVS chapter and the LLM Top 10", () => {
    const chapters = [...new Set(ASVS.map((item) => item.chapter))];
    expect([...REVIEWED_CHAPTERS].sort()).toEqual([...chapters, "LLM"].sort());
  });

  it("map every Top 10:2025 risk", () => {
    expect(TOP10.map((entry) => entry.id)).toEqual([
      "A01",
      "A02",
      "A03",
      "A04",
      "A05",
      "A06",
      "A07",
      "A08",
      "A09",
      "A10",
    ]);
  });

  it("pass every check", () => {
    expect(checkSecurityData(real)).toEqual([]);
  });

  it("count every in-scope requirement once in the summary", () => {
    const summary = summarise();
    const recorded =
      summary.pass + summary.fixed + summary.accepted + summary.notApplicable + summary.fail;
    expect(recorded + summary.unrecorded).toBe(summary.inScope);
    expect(summary.inScope + summary.leftOut).toBe(ASVS.length);
  });
});
