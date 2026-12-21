import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { buildKerbieCall, todayBlock } from "./call";
import { KERBIE_MODELS, roleModels } from "./config";
import { isFallbackModel } from "./fallback-model";
import { KNOWLEDGE, KNOWLEDGE_SHA256 } from "./knowledge";
import { CUSTOMER_PROMPT, DONT_KNOW, GUEST_PROMPT, PROMPT_SHA256 } from "./prompt";

// The cached prefix and the one function that builds every model call (7.2, decisions 3 to 5, 15).

const RAW = readFileSync(new URL("./knowledge.md", import.meta.url), "utf8");

afterEach(() => vi.unstubAllEnvs());

const CUSTOMER = { userId: "u1", customerId: "c1", staff: null } as never;
const OTHER = { userId: "u2", customerId: "c2", staff: null } as never;

describe("the knowledge file", () => {
  it("is under 5,000 tokens", () => {
    expect(KNOWLEDGE.length / 4).toBeLessThan(5000);
  });

  it("has no HTML comments once loaded", () => {
    expect(KNOWLEDGE).not.toContain("<!--");
  });

  it("names a source under every section", () => {
    const sections = RAW.split(/^## /m).slice(1);
    expect(sections.length).toBeGreaterThan(5);
    for (const section of sections)
      expect(section, section.split("\n")[0]).toMatch(/<!-- source: /);
  });

  it("says when Kerb is a demo, and lists contact us", () => {
    expect(KNOWLEDGE).toMatch(/demo/i);
    expect(KNOWLEDGE).toContain("mailto:hello@kerb.opsedsolutions.com");
  });
});

describe("the cached prefix", () => {
  it("holds no date, reference or per-request value, for either role", () => {
    for (const raw of [GUEST_PROMPT, CUSTOMER_PROMPT]) {
      // The fixed date is the style example for writing dates; the ISO one shows the tools' format
      const prompt = raw.replace('Dates like "14 Mar 2027"', "").replace("as 2027-03-14", "");
      expect(prompt).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(prompt).not.toMatch(
        /\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* 20\d\d/,
      );
      expect(prompt).not.toMatch(/KRB-\d/);
    }
    expect(buildKerbieCall(null).instructions).toEqual(buildKerbieCall(null).instructions);
    expect(buildKerbieCall(CUSTOMER).instructions).toBe(buildKerbieCall(OTHER).instructions);
  });

  it("is the role's prompt, then the knowledge file, with the cache marker", () => {
    expect(buildKerbieCall(CUSTOMER).instructions.content).toBe(
      `${CUSTOMER_PROMPT}\n\n<knowledge>\n${KNOWLEDGE}\n</knowledge>`,
    );
    const { instructions } = buildKerbieCall(null);
    expect(instructions.role).toBe("system");
    expect(instructions.content).toBe(`${GUEST_PROMPT}\n\n<knowledge>\n${KNOWLEDGE}\n</knowledge>`);
    expect(instructions.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });

  // Fix after 7.5: a date of birth is checked as soon as it's given, so the customer's model needs
  // today's date, sent after the cache marker so the prefix stays the same
  it("sends a customer's model today's London date after the cached prefix, and a guest's nothing", () => {
    const late = new Date("2026-12-17T23:30:00Z");
    const customer = buildKerbieCall(CUSTOMER, { now: late }).system;
    expect(customer).toHaveLength(2);
    expect(customer[0]).toBe(buildKerbieCall(OTHER).instructions);
    expect(customer[1]).toEqual({ role: "system", content: todayBlock(late).content });
    expect(customer[1]!.content).toMatch(/^Today is 17 Dec 2026\./);
    expect(customer[1]!.providerOptions).toBeUndefined();
    const summer = buildKerbieCall(CUSTOMER, { now: new Date("2026-07-01T23:30:00Z") }).system;
    expect(summer[1]!.content).toMatch(/^Today is 2 Jul 2026\./);
    expect(buildKerbieCall(null).system).toEqual([buildKerbieCall(null).instructions]);
    expect(CUSTOMER_PROMPT).toContain("Check each date silently as soon as the customer gives it");
    expect(CUSTOMER_PROMPT).toContain("before their 17th birthday");
  });

  // Fix after 7.5: the panel sends only the last 10 messages, so a long collection keeps its own notes
  it("has Kerbie carry the details collected so far in each reply", () => {
    expect(CUSTOMER_PROMPT).toContain('start each reply with one line, "So far:"');
    expect(CUSTOMER_PROMPT).toContain("never ask again for one that's in it");
  });

  it("lets the customer's Kerbie propose changes and never claim one is made (7.5, decision 16)", () => {
    expect(CUSTOMER_PROMPT).toContain("Here's the change. Nothing's changed yet.");
    expect(CUSTOMER_PROMPT).toContain("You never make a change");
    expect(CUSTOMER_PROMPT).not.toContain("can't change anything");
    expect(GUEST_PROMPT).toContain("can't change anything");
  });

  it("carries the I-don't-know line and hashes of both parts", () => {
    expect(GUEST_PROMPT).toContain(DONT_KNOW);
    expect(CUSTOMER_PROMPT).toContain(DONT_KNOW);
    expect(PROMPT_SHA256.guest).toMatch(/^[0-9a-f]{64}$/);
    expect(PROMPT_SHA256.customer).toMatch(/^[0-9a-f]{64}$/);
    expect(PROMPT_SHA256.guest).not.toBe(PROMPT_SHA256.customer);
    expect(KNOWLEDGE_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("buildKerbieCall", () => {
  it("sets the config's thinking and effort", () => {
    expect(buildKerbieCall(null).providerOptions).toEqual({
      anthropic: {
        thinking: { type: roleModels("guest").main.thinking },
        effort: roleModels("guest").main.effort,
      },
    });
  });

  // Follow-up to #177: Sonnet thinks before its first tool, so its reasoning isn't written as
  // text the panel shows; "omitted" keeps the thinking itself off the wire
  it("a customer's Kerbie thinks adaptively, with the thinking left out of the response", () => {
    expect(buildKerbieCall(CUSTOMER).providerOptions).toEqual({
      anthropic: { thinking: { type: "adaptive", display: "omitted" }, effort: "medium" },
    });
  });

  // 7.6, decisions 1 and 5
  it("each role gets its configured main model", () => {
    expect(buildKerbieCall(null).models.main.model).toBe(KERBIE_MODELS.guest.main);
    expect(buildKerbieCall(CUSTOMER).models.main.model).toBe(KERBIE_MODELS.customer.main);
  });

  it("a role with a fallback gets the wrapper, one without gets the bare model", () => {
    for (const actor of [null, CUSTOMER]) {
      const call = buildKerbieCall(actor);
      const model = call.model as { modelId: string };
      expect(model.modelId).toBe(call.models.main.model);
      expect(isFallbackModel(call.model)).toBe(call.models.fallback !== null);
    }
  });

  it("the eval's model is never wrapped", () => {
    const call = buildKerbieCall(null, { model: "claude-haiku-5-5" });
    expect(call.models.fallback).toBeNull();
    expect(isFallbackModel(call.model)).toBe(false);
  });

  it("gives guests the review tool and customers the account and action tools too (7.4, 7.5)", () => {
    expect(Object.keys(buildKerbieCall(null).tools)).toEqual(["getReviewSummary"]);
    expect(Object.keys(buildKerbieCall(CUSTOMER).tools)).toEqual([
      "addDriver",
      "changeAddons",
      "changeAddress",
      "getMyClaims",
      "getMyDocuments",
      "getMyPolicies",
      "getReviewSummary",
      "removeDriver",
    ]);
    expect(buildKerbieCall(null).role).toBe("guest");
    expect(buildKerbieCall(CUSTOMER).role).toBe("customer");
  });

  it("stops after 3 steps, and the last one can't call a tool", async () => {
    const call = buildKerbieCall(CUSTOMER);
    const prepare = (stepNumber: number) =>
      call.prepareStep({ stepNumber, steps: [], messages: [] } as never);
    expect(await prepare(0)).toBeUndefined();
    expect(await prepare(1)).toBeUndefined();
    expect(await prepare(2)).toEqual({ toolChoice: "none" });
    const stop = [call.stopWhen].flat()[0]!;
    expect(await stop({ steps: [{}, {}] } as never)).toBe(false);
    expect(await stop({ steps: [{}, {}, {}] } as never)).toBe(true);
  });

  it("uses the guest model unless the mock is asked for", () => {
    const { model } = buildKerbieCall(null);
    expect(typeof model === "string" ? model : model.modelId).toBe(KERBIE_MODELS.guest.main);
  });

  it("the eval can ask for another model, with that model's thinking setting", () => {
    const call = buildKerbieCall(null, { model: "claude-haiku-5-5" });
    expect(typeof call.model === "string" ? call.model : call.model.modelId).toBe(
      "claude-haiku-5-5",
    );
    expect(call.providerOptions).toEqual({
      anthropic: { thinking: { type: "disabled" }, effort: "low" },
    });
  });

  it("KERBIE_MOCK_MODEL=1 gives the mock, except in production", () => {
    vi.stubEnv("KERBIE_MOCK_MODEL", "1");
    const mock = buildKerbieCall(null).model;
    expect(typeof mock === "string" ? mock : mock.modelId).toBe("kerbie-mock");

    vi.stubEnv("VERCEL_TARGET_ENV", "production");
    const real = buildKerbieCall(null).model;
    expect(typeof real === "string" ? real : real.modelId).toBe(KERBIE_MODELS.guest.main);
  });
});
