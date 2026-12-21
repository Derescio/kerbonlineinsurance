import { asSchema } from "ai";
import { describe, expect, it } from "vite-plus/test";

import {
  KERBIE_JUDGE,
  KERBIE_LIMITS,
  KERBIE_MODELS,
  PREFIX_TOKENS_MAX,
  PRICES,
  THINKING_OFF,
  chatSettingsFor,
  costUsd,
  modelKey,
  roleModels,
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

  // 7.6, decision 1: a main model and an optional fallback per role, all in config
  it("every model in KERBIE_MODELS has a thinking setting and a price", () => {
    for (const { main, fallback } of Object.values(KERBIE_MODELS)) {
      for (const id of [main, ...(fallback ? [fallback] : [])]) {
        expect(THINKING_OFF[id], id).toBeDefined();
        expect(PRICES[id], id).toBeDefined();
      }
    }
  });

  it("roleModels gives each role its configured models, effort and 600 tokens", () => {
    for (const role of ["guest", "customer"] as const) {
      const models = roleModels(role);
      const config: {
        main: string;
        fallback: string | null;
        firstChunkMs: number | null;
        mainEffort?: string;
      } = KERBIE_MODELS[role];
      expect(models.main.model).toBe(config.main);
      expect(models.main.effort).toBe(config.mainEffort ?? "low");
      expect(models.main.maxOutputTokens).toBe(600);
      expect(models.fallback).toEqual(config.fallback ? chatSettingsFor(config.fallback) : null);
      expect(models.firstChunkMs).toBe(config.firstChunkMs);
    }
  });

  it("an override is the eval's: that model, no fallback, no timeout", () => {
    expect(roleModels("customer", "claude-haiku-5-5")).toEqual({
      main: chatSettingsFor("claude-haiku-5-5"),
      fallback: null,
      firstChunkMs: null,
    });
  });

  it("modelKey finds the price key for a dated id and falls back otherwise", () => {
    expect(modelKey("claude-sonnet-5-5", "x")).toBe("claude-sonnet-5-5");
    expect(modelKey("claude-sonnet-5-5-20261201", "x")).toBe("claude-sonnet-5-5");
    expect(modelKey("kerbie-mock", "claude-haiku-5-5")).toBe("claude-haiku-5-5");
    expect(modelKey("claude-sonnet-5-50", "x")).toBe("x");
  });

  it("the judge is a different model, with its own prices", () => {
    expect(KERBIE_JUDGE.model).toBe("claude-opus-5-5");
    expect(KERBIE_JUDGE.model).not.toBe(KERBIE_MODELS.guest.main);
    expect(KERBIE_JUDGE.model).not.toBe(KERBIE_MODELS.customer.main);
    expect(PRICES[KERBIE_JUDGE.model]).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite5m: 5,
    });
  });

  // The eval can try another chat model without changing Kerbie's default
  it("gives each chat model its own way of turning thinking off", () => {
    expect(chatSettingsFor("claude-sonnet-5-5")).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      thinking: "between_tools",
      effort: "low",
      maxOutputTokens: 600,
    });
    expect(chatSettingsFor("claude-haiku-5-5")).toMatchObject({
      model: "claude-haiku-5-5",
      thinking: "disabled",
    });
    expect(() => chatSettingsFor("claude-unknown")).toThrow(/claude-unknown/);
  });

  it("customers' Sonnet thinks adaptively; the guest's Sonnet fallback keeps between_tools", () => {
    expect(roleModels("customer").main.thinking).toBe("adaptive");
    // At low effort it barely thought; medium so the reasoning moves out of the text
    expect(roleModels("customer").main.effort).toBe("medium");
    expect(roleModels("guest").main.effort).toBe("low");
    expect(roleModels("guest").fallback?.thinking).toBe("between_tools");
    // The eval's --model tries a model with its own default, as before
    expect(roleModels("customer", "claude-sonnet-5-5").main.thinking).toBe("between_tools");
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

  // 7.6, decision 11 (Damion, 20 Dec 2026): $0.75, so the quota, not the cap, stops a normal customer
  it("allows 50 messages and $0.75 a day per subject", () => {
    expect(KERBIE_LIMITS).toEqual({ messagesPerDay: 50, personalCapMicros: 750_000 });
  });
});
