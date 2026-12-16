import { describe, expect, it } from "vite-plus/test";

import { toMicros } from "./cost";
import { costUsd } from "./config";
import { DONT_KNOW } from "./prompt";
import { turnUsage } from "./usage";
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
    model: "claude-sonnet-5-5",
    reservedMicros: 18_750,
    userId: null,
    actor: "guest",
    page: "/_site/",
    ttftMs: 300,
    latencyMs: 1_200,
  });

describe("turnUsage", () => {
  it("records the tools that ran, sorted and once each (7.4, decision 8)", () => {
    const row = turnUsage(end(), {
      model: "claude-sonnet-5-5",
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
    expect(row).toMatchObject({ costMicros: 18_750, inputTokens: 0, outputTokens: 0 });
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
