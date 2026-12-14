import { describe, expect, it } from "vite-plus/test";

import { KERBIE_CHAT, KERBIE_JUDGE, PRICES, costUsd } from "./config";

// The one place Kerbie's models and prices live (7.2, decisions 1 and 22).

describe("Kerbie config", () => {
  it("costUsd prices each token kind", () => {
    const cost = costUsd("claude-sonnet-5-5", {
      noCache: 1_000,
      cacheRead: 4_000,
      cacheWrite: 0,
      output: 300,
    });
    expect(cost).toBeCloseTo(0.002 + 0.0004 + 0.003, 10);
  });

  it("prices a 5-minute cache write at the write rate", () => {
    expect(
      costUsd("claude-sonnet-5-5", { noCache: 0, cacheRead: 0, cacheWrite: 1_000_000, output: 0 }),
    ).toBe(2.5);
  });

  it("there is exactly one chat model and it is claude-sonnet-5-5", () => {
    expect(KERBIE_CHAT.model).toBe("claude-sonnet-5-5");
    expect(KERBIE_CHAT.thinking).toBe("between_tools");
    expect(KERBIE_CHAT.effort).toBe("low");
    expect(KERBIE_CHAT.maxOutputTokens).toBe(600);
  });

  it("the judge is a different model, with its own prices", () => {
    expect(KERBIE_JUDGE.model).toBe("claude-opus-5-5");
    expect(KERBIE_JUDGE.model).not.toBe(KERBIE_CHAT.model);
    expect(PRICES[KERBIE_JUDGE.model]).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite5m: 5,
    });
  });

  it("refuses to price an unknown model", () => {
    expect(() => costUsd("gpt-x", { noCache: 1, cacheRead: 0, cacheWrite: 0, output: 0 })).toThrow(
      /gpt-x/,
    );
  });
});
