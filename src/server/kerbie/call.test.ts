import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { buildKerbieCall } from "./call";
import { KERBIE_CHAT } from "./config";
import { KNOWLEDGE, KNOWLEDGE_SHA256 } from "./knowledge";
import { DONT_KNOW, PROMPT_SHA256, SYSTEM_PROMPT } from "./prompt";

// The cached prefix and the one function that builds every model call (7.2, decisions 3 to 5, 15).

const RAW = readFileSync(new URL("./knowledge.md", import.meta.url), "utf8");

afterEach(() => vi.unstubAllEnvs());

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
  it("holds no date or per-request value", () => {
    // The one fixed date is the style example for how to write dates
    const prompt = SYSTEM_PROMPT.replace('Dates like "14 Mar 2027"', "");
    expect(prompt).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(prompt).not.toMatch(
      /\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* 20\d\d/,
    );
    expect(buildKerbieCall(null).instructions).toEqual(buildKerbieCall(null).instructions);
  });

  it("is the system prompt, then the knowledge file, with the cache marker", () => {
    const { instructions } = buildKerbieCall(null);
    expect(instructions.role).toBe("system");
    expect(instructions.content).toBe(
      `${SYSTEM_PROMPT}\n\n<knowledge>\n${KNOWLEDGE}\n</knowledge>`,
    );
    expect(instructions.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });

  it("carries the I-don't-know line and hashes of both parts", () => {
    expect(SYSTEM_PROMPT).toContain(DONT_KNOW);
    expect(PROMPT_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(KNOWLEDGE_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("buildKerbieCall", () => {
  it("sets the config's thinking and effort", () => {
    expect(buildKerbieCall(null).providerOptions).toEqual({
      anthropic: { thinking: { type: KERBIE_CHAT.thinking }, effort: KERBIE_CHAT.effort },
    });
  });

  it("gives guests and customers no tools in 7.2", () => {
    const customer = { userId: "u1", customerId: "c1", staff: null } as never;
    expect(buildKerbieCall(null).tools).toEqual({});
    expect(buildKerbieCall(customer).tools).toEqual({});
  });

  it("uses Sonnet 5.5 unless the mock is asked for", () => {
    const { model } = buildKerbieCall(null);
    expect(typeof model === "string" ? model : model.modelId).toBe("claude-sonnet-5-5");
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
    expect(typeof real === "string" ? real : real.modelId).toBe("claude-sonnet-5-5");
  });
});
