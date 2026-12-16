import { asSchema } from "ai";
import { describe, expect, it } from "vite-plus/test";

import {
  KERBIE_CHAT,
  KERBIE_JUDGE,
  KERBIE_LIMITS,
  PREFIX_TOKENS_MAX,
  PRICES,
  chatSettingsFor,
  costUsd,
} from "./config";
import { KNOWLEDGE } from "./knowledge";
import { CUSTOMER_PROMPT, GUEST_PROMPT } from "./prompt";
import { toolsFor } from "./tools";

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

  // The eval can try another chat model without changing Kerbie's default
  it("gives each chat model its own way of turning thinking off", () => {
    expect(chatSettingsFor("claude-sonnet-5-5")).toEqual(KERBIE_CHAT);
    expect(chatSettingsFor("claude-haiku-5-5")).toEqual({
      ...KERBIE_CHAT,
      model: "claude-haiku-5-5",
      thinking: "disabled",
    });
    expect(() => chatSettingsFor("claude-unknown")).toThrow(/claude-unknown/);
  });

  it("prices Haiku 5.5", () => {
    expect(PRICES["claude-haiku-5-5"]).toEqual({
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite5m: 0.125,
    });
  });

  it("refuses to price an unknown model", () => {
    expect(() => costUsd("gpt-x", { noCache: 1, cacheRead: 0, cacheWrite: 0, output: 0 })).toThrow(
      /gpt-x/,
    );
  });
});

describe("Kerbie limits (7.3)", () => {
  it("PREFIX_TOKENS_MAX covers each role's prompt, knowledge and tools (7.4, decision 12)", async () => {
    const toolText = async (actor: Parameters<typeof toolsFor>[0]) =>
      JSON.stringify(
        await Promise.all(
          Object.entries(toolsFor(actor)).map(async ([name, t]) => ({
            name,
            description: t.description,
            inputSchema: await asSchema(t.inputSchema).jsonSchema,
          })),
        ),
      );
    const customer = { userId: "u1", customerId: "c1", staff: null } as never;
    expect(
      (GUEST_PROMPT.length + KNOWLEDGE.length + (await toolText(null)).length) / 4,
    ).toBeLessThan(PREFIX_TOKENS_MAX.guest);
    expect(
      (CUSTOMER_PROMPT.length + KNOWLEDGE.length + (await toolText(customer)).length) / 4,
    ).toBeLessThan(PREFIX_TOKENS_MAX.customer);
  });

  it("starts at 50 messages and $0.25 a day per subject", () => {
    expect(KERBIE_LIMITS).toEqual({ messagesPerDay: 50, personalCapMicros: 250_000 });
  });
});
