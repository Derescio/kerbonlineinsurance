import { existsSync } from "node:fs";

// The 7.2 live check (plan Task 1): two real calls with Kerbie's settings and a cacheable prefix.
// The second must read from the cache. Costs well under 1p. Needs ANTHROPIC_API_KEY.
//   vp run kerbie:live-check

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

if (!process.env.ANTHROPIC_API_KEY) {
  console.log("No ANTHROPIC_API_KEY: live check skipped");
  process.exit(0);
}

const { createAnthropic } = await import("@ai-sdk/anthropic");
const { streamText } = await import("ai");
const { roleModels } = await import("../src/server/kerbie/config.ts");
const KERBIE_CHAT = roleModels("guest").main;

let lastBody: { thinking?: unknown; output_config?: unknown } | undefined;
const anthropic = createAnthropic({
  fetch: async (url, init) => {
    if (typeof init?.body === "string") lastBody = JSON.parse(init.body);
    return fetch(url, init);
  },
});

// ~2,000 tokens, over Sonnet 5.5's 512-token minimum, and unique per run so the first call writes
const filler = `Run ${Date.now()}. ${"Kerb answers questions about cover, excess and claims. ".repeat(220)}`;

async function call(label: string) {
  const started = performance.now();
  let firstMs: number | undefined;
  const result = streamText({
    model: anthropic(KERBIE_CHAT.model),
    maxOutputTokens: 60,
    instructions: {
      role: "system",
      content: `Answer in one short sentence.\n${filler}`,
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
    },
    messages: [{ role: "user", content: "What is an excess?" }],
    providerOptions: {
      anthropic: { thinking: { type: KERBIE_CHAT.thinking }, effort: KERBIE_CHAT.effort },
    },
  });
  for await (const _ of result.textStream) firstMs ??= performance.now() - started;
  const usage = await result.usage;
  const details = usage.inputTokenDetails;
  console.log(
    `${label}: ttft ${Math.round(firstMs ?? -1)} ms, total ${Math.round(performance.now() - started)} ms,`,
    `no-cache ${details.noCacheTokens}, cache read ${details.cacheReadTokens}, cache write ${details.cacheWriteTokens},`,
    `output ${usage.outputTokens}`,
  );
  return details.cacheReadTokens ?? 0;
}

try {
  await call("cold");
  console.log(
    "request thinking:",
    JSON.stringify(lastBody?.thinking),
    "output_config:",
    JSON.stringify(lastBody?.output_config),
  );
  const warmRead = await call("warm");
  if (warmRead > 0) {
    console.log("Live check passed: the warm call read from the cache.");
  } else {
    console.error("Live check FAILED: the warm call read nothing from the cache.");
    process.exitCode = 1;
  }
} catch (error) {
  console.error("Live check FAILED:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
