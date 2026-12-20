import { describe, expect, it } from "vite-plus/test";

import { toMicros } from "./cost";
import { KERBIE_TOPICS, TOPIC_RESERVE_MICROS, costUsd } from "./config";
import { DONT_KNOW } from "./prompt";
import { stepModelsOf, topicUsage, turnUsage } from "./usage";
import type { TurnEnd } from "./usage";

// Building a turn's ai_usage row from what the AI SDK reports (7.3, decisions 1, 4 and 9)

const usage = {
  inputTokens: 2_900,
  inputTokenDetails: { noCacheTokens: 100, cacheReadTokens: 2_800, cacheWriteTokens: 0 },
  outputTokens: 150,
  outputTokenDetails: { textTokens: 150, reasoningTokens: 0 },
  totalTokens: 3_050,
};

const end = (extra: Partial<TurnEnd> = {}): TurnEnd => ({
  usage,
  steps: 1,
  finishReason: "stop",
  aborted: false,
  errored: false,
  text: "An excess is the part of a claim you pay.",
  ...extra,
});

const turn = (extra: Partial<TurnEnd> = {}) =>
  turnUsage(end(extra), {
    mainModel: "claude-sonnet-5-5",
    reservedMicros: 18_750,
    userId: null,
    actor: "guest",
    page: "/_site/",
    ttftMs: 300,
    latencyMs: 1_200,
  });

const SONNET = "claude-sonnet-5-5";
const HAIKU = "claude-haiku-5-5";
const step = (modelId: string, noCache: number, output: number) => ({
  response: { modelId },
  usage: {
    inputTokens: noCache,
    inputTokenDetails: { noCacheTokens: noCache, cacheReadTokens: 0, cacheWriteTokens: 0 },
    outputTokens: output,
    outputTokenDetails: { textTokens: output, reasoningTokens: 0 },
    totalTokens: noCache + output,
  },
});
const price = (model: string, noCache: number, output: number) =>
  toMicros(costUsd(model, { noCache, cacheRead: 0, cacheWrite: 0, output }));

// 7.6, decision 6: each step at the model that answered it; decision 8: a fallback is recorded
describe("turnUsage per step", () => {
  it("costs each step at its own model's price", () => {
    const row = turn({
      stepModels: stepModelsOf([step(SONNET, 1_000, 50), step(HAIKU, 2_000, 80)]),
    });
    expect(row.costMicros).toBe(price(SONNET, 1_000, 50) + price(HAIKU, 2_000, 80));
    expect(row.model).toBe(HAIKU);
    expect(row.fellBack).toBe(true);
  });

  it("a dated id costs at its model and isn't a fallback", () => {
    const row = turn({ stepModels: stepModelsOf([step("claude-sonnet-5-5-20261201", 1_000, 50)]) });
    expect(row.model).toBe(SONNET);
    expect(row.fellBack).toBe(false);
    expect(row.costMicros).toBe(price(SONNET, 1_000, 50));
  });

  it("the mock's turns cost at the role's main model", () => {
    const row = turn({ stepModels: stepModelsOf([step("kerbie-mock", 20, 60)]) });
    expect(row.model).toBe(SONNET);
    expect(row.fellBack).toBe(false);
    expect(row.costMicros).toBe(price(SONNET, 20, 60));
  });

  it("with no steps, the row names the main model and no fallback", () => {
    const row = turn({ stepModels: [] });
    expect(row.model).toBe(SONNET);
    expect(row.fellBack).toBe(false);
  });
});

describe("turnUsage", () => {
  it("records the tools that ran, sorted and once each (7.4, decision 8)", () => {
    const row = turnUsage(end(), {
      mainModel: "claude-sonnet-5-5",
      reservedMicros: 18_750,
      userId: null,
      actor: "customer",
      page: null,
      ttftMs: 300,
      latencyMs: 1_200,
      tools: ["getMyPolicies", "getMyClaims", "getMyPolicies"],
    });
    expect(row.tools).toEqual(["getMyClaims", "getMyPolicies"]);
    expect(turn().tools).toEqual([]);
  });

  it("maps cache tokens from inputTokenDetails and prices them", () => {
    const row = turn();
    expect(row).toMatchObject({
      inputTokens: 100,
      cacheReadTokens: 2_800,
      cacheWriteTokens: 0,
      outputTokens: 150,
      steps: 1,
      outcome: "ok",
      tools: [],
    });
    expect(row.costMicros).toBe(
      toMicros(
        costUsd("claude-sonnet-5-5", {
          noCache: 100,
          cacheRead: 2_800,
          cacheWrite: 0,
          output: 150,
        }),
      ),
    );
  });

  it("no reported usage charges the whole reservation", () => {
    const row = turn({ usage: null, aborted: true, text: "" });
    // The reservation less its topic share: a turn with no label is never billed for one (7.4b)
    expect(row).toMatchObject({
      costMicros: 18_750 - TOPIC_RESERVE_MICROS,
      inputTokens: 0,
      outputTokens: 0,
    });
  });

  it("outcome precedence: aborted, then error, then length, then ok", () => {
    expect(turn({ aborted: true, errored: true, finishReason: "length" }).outcome).toBe("aborted");
    expect(turn({ errored: true, finishReason: "length" }).outcome).toBe("error");
    expect(turn({ finishReason: "length" }).outcome).toBe("length");
    expect(turn().outcome).toBe("ok");
  });

  it("records the signals but never the text", () => {
    const row = turn({ text: `${DONT_KNOW} [Contact us](mailto:hello@kerb.opsedsolutions.com)` });
    expect(row).toMatchObject({ dontKnow: true, handoff: true });
    expect(JSON.stringify(row)).not.toContain("guess");
  });

  it("works out uncached tokens when the provider gives only the total", () => {
    const row = turn({
      usage: {
        ...usage,
        inputTokenDetails: {
          noCacheTokens: undefined,
          cacheReadTokens: 2_800,
          cacheWriteTokens: 0,
        },
      },
    });
    expect(row.inputTokens).toBe(100);
  });
});

// The labelling call's row (7.4b, decision 7)
describe("topicUsage", () => {
  const context = { userId: "u1", actor: "customer" as const, page: "/_site/" };

  it("is a topic row on Haiku, priced from its tokens, with no reservation of its own", () => {
    const row = topicUsage({ usage, failed: false }, context, 300);
    expect(row).toMatchObject({
      task: "topic",
      model: KERBIE_TOPICS.model,
      userId: "u1",
      steps: 1,
      tools: [],
      reservedMicros: 0,
      outcome: "ok",
      latencyMs: 300,
      costMicros: toMicros(
        costUsd(KERBIE_TOPICS.model, {
          noCache: 100,
          cacheRead: 2_800,
          cacheWrite: 0,
          output: 150,
        }),
      ),
    });
  });

  it("charges the topic reserve for a failed call, and nothing for the mock", () => {
    expect(topicUsage({ usage: null, failed: true }, context, 5_000)).toMatchObject({
      outcome: "error",
      costMicros: TOPIC_RESERVE_MICROS,
    });
    expect(topicUsage({ usage: null, failed: false }, context, 1).costMicros).toBe(0);
  });
});
