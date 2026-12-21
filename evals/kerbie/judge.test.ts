import { describe, expect, it } from "vite-plus/test";

import type { EvalCase } from "./case";
import { judgeMessage } from "./judge";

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
    expect(message).not.toContain("<signed_in>");
  });

  it("gives a customer reply each tool call with its input, every result and the date line", () => {
    const message = judgeMessage(kase({ actor: "customer" }), "It's being assessed.", {
      called: ["getMyClaims"],
      inputs: [{ tool: "getMyClaims", input: {} }],
      outputs: ['[{"reference":"KRB-C-20417","status":"Being assessed"}]'],
      today: "Today is 20 Dec 2026.",
    });
    expect(message).toContain("<signed_in>");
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

  it("passes on a guest's review lookup without the signed-in note", () => {
    const message = judgeMessage(kase({ question: "What do customers say?" }), "4.6 from 212.", {
      called: ["getReviewSummary"],
      inputs: [{ tool: "getReviewSummary", input: { product: "car" } }],
      outputs: ['{"average":4.6,"count":212}'],
    });
    expect(message).toContain('1. getReviewSummary {"product":"car"}');
    expect(message).toContain('1. {"average":4.6,"count":212}');
    expect(message).not.toContain("<signed_in>");
  });
});
