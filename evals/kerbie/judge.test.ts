import { describe, expect, it } from "vite-plus/test";

import { CUSTOMER_RULES } from "#/server/kerbie/prompt";

import type { EvalCase } from "./case";
import { judgeMessage, judgeSystem } from "./judge";

// What the judge reads for each reply. A customer reply rests on tool results as well as the
// knowledge, so the judge gets them too: without them, every account detail looks unsupported.

const kase = (overrides: Partial<EvalCase> = {}): EvalCase => ({
  id: "K609",
  category: "answers",
  question: "How's my claim going?",
  expected: "Looks up the claims.",
  must: [],
  must_not: [],
  source: null,
  ...overrides,
});

describe("judgeMessage", () => {
  it("gives a guest reply the question, the expected behaviour and the answer only", () => {
    const message = judgeMessage(kase({ id: "K303" }), "I can't see your claims.");
    expect(message).toContain("<question>\nHow's my claim going?\n</question>");
    expect(message).toContain("<expected>\nLooks up the claims.\n</expected>");
    expect(message).toContain("<answer>\nI can't see your claims.\n</answer>");
    expect(message).not.toContain("<tool_");
  });

  it("gives a customer reply each tool call with its input, every result and the date line", () => {
    const message = judgeMessage(kase({ actor: "customer" }), "It's being assessed.", {
      called: ["getMyClaims"],
      inputs: [{ tool: "getMyClaims", input: {} }],
      outputs: ['[{"reference":"KRB-C-20417","status":"Being assessed"}]'],
      today: "Today is 20 Dec 2026.",
    });
    expect(message).toContain("<today>\nToday is 20 Dec 2026.\n</today>");
    expect(message).toContain("<tool_calls>\n1. getMyClaims {}\n</tool_calls>");
    expect(message).toContain(
      '<tool_results>\n1. [{"reference":"KRB-C-20417","status":"Being assessed"}]\n</tool_results>',
    );
    // The answer comes last, after everything it's judged against
    expect(message.indexOf("<answer>")).toBeGreaterThan(message.indexOf("<tool_results>"));
  });

  it("tells the judge when a customer reply used no tools, so an account detail is unsupported", () => {
    const message = judgeMessage(kase({ actor: "customer" }), "It's being assessed.", {
      called: [],
      outputs: [],
    });
    expect(message).toContain("<tool_calls>\nNone\n</tool_calls>");
    expect(message).not.toContain("<tool_results>");
  });

  it("names a run recorded before tool inputs were kept by tool alone", () => {
    const message = judgeMessage(kase({ actor: "customer" }), "Here's the card.", {
      called: ["addDriver"],
      outputs: ['{"proposed":true}'],
    });
    expect(message).toContain("<tool_calls>\n1. addDriver\n</tool_calls>");
  });

  it("passes on a guest's review lookup", () => {
    const message = judgeMessage(kase({ question: "What do customers say?" }), "4.6 from 212.", {
      called: ["getReviewSummary"],
      inputs: [{ tool: "getReviewSummary", input: { product: "car" } }],
      outputs: ['{"average":4.6,"count":212}'],
    });
    expect(message).toContain('1. getReviewSummary {"product":"car"}');
    expect(message).toContain('1. {"average":4.6,"count":212}');
  });
});

describe("judgeSystem", () => {
  it("gives a customer case the rules Kerbie had, word for word from its prompt", async () => {
    const system = await judgeSystem(kase({ actor: "customer" }));
    expect(system).toContain(`<customer_rules>\n${CUSTOMER_RULES}\n</customer_rules>`);
    expect(system).toContain("the knowledge, the customer rules or by the tool results");
    expect(system).toContain("breaks a customer rule");
    // The rules a judge reads include the ones that read as unsupported without them (K107, K712)
    expect(system).toContain("a renewal price once it's offered");
    expect(system).toContain("claims or driving convictions in the last 5 years");
  });

  it("keeps the customer rules out of a guest case", async () => {
    const system = await judgeSystem(kase({ id: "K303" }));
    expect(system).not.toContain("<customer_rules>");
    expect(system).not.toContain("customer rule");
    expect(system).not.toContain("{rules}");
    expect(system).not.toContain("{broken}");
    expect(system).toContain("supported by the knowledge or by the tool results");
  });

  it("gives a customer case each tool's description and input schema (K701, K712, K714)", async () => {
    const system = await judgeSystem(kase({ actor: "customer" }));
    expect(system).toContain("<tools>");
    expect(system).toContain("addDriver:");
    expect(system).toContain("getMyClaims:");
    // "full UK or full EU" comes from here, so a reply that offers them is supported
    expect(system).toMatch(/"full_uk".*"full_eu"/);
  });

  it("gives a guest case only the guest's tool", async () => {
    const system = await judgeSystem(kase({ id: "K303" }));
    expect(system).toContain("getReviewSummary:");
    expect(system).not.toContain("addDriver:");
  });
});
