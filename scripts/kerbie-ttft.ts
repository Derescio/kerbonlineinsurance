import { existsSync } from "node:fs";

import { createServer, createServerModuleRunner } from "vite-plus";

// Time to first token, measured on the real model (7.2, decision 22). Costs a few pence: by hand.
//   vp run kerbie:ttft
// Each of 20 questions runs twice: cold (the prefix with a unique marker, so it must be written to
// the cache) and warm (the real prefix, already cached). Prints p50/p95 for both against the 1.5 s
// target, the prefix's token count and the cache use per call. Exits 1 if no warm call read the cache.

const QUESTIONS = [
  "What's an excess?",
  "What does comprehensive cover include?",
  "How do I make a claim?",
  "Can I pay monthly?",
  "What's the difference between Comprehensive and Plus?",
  "What add-ons are there for car insurance?",
  "Is accidental damage included in home insurance?",
  "Where are my documents?",
  "What voluntary excess can I choose?",
  "What happens after I send a claim?",
  "Does Essential cover my own car?",
  "How long does a quote take?",
  "What is motor legal protection?",
  "Can I save a quote?",
  "What's in the policy schedule?",
  "Do you do travel insurance?",
  "Is this real insurance?",
  "What does home emergency cover do?",
  "Will my claim be paid?",
  "How do I contact you?",
];

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set: this measures the real model.");
  process.exit(1);
}
delete process.env.KERBIE_MOCK_MODEL;

const server = await createServer({
  configFile: false,
  appType: "custom",
  logLevel: "error",
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });

let code = 0;
try {
  const { streamText } = await import("ai");
  const { buildKerbieCall } = await runner.import<typeof import("../src/server/kerbie/call.ts")>(
    "/src/server/kerbie/call.ts",
  );
  const { KERBIE_CHAT } = await runner.import<typeof import("../src/server/kerbie/config.ts")>(
    "/src/server/kerbie/config.ts",
  );
  const { percentile } = await runner.import<typeof import("../evals/kerbie/summary.ts")>(
    "/evals/kerbie/summary.ts",
  );

  const call = buildKerbieCall(null);
  const stamp = Date.now();

  async function timed(question: string, marker: string | null) {
    const instructions = marker
      ? { ...call.instructions, content: `${call.instructions.content}\n\n(run ${marker})` }
      : call.instructions;
    const started = performance.now();
    let first: number | null = null;
    const result = streamText({
      model: call.model,
      instructions,
      messages: [{ role: "user", content: question }],
      providerOptions: call.providerOptions,
      maxOutputTokens: KERBIE_CHAT.maxOutputTokens,
    });
    for await (const _ of result.textStream) first ??= performance.now() - started;
    const u = (await result.usage).inputTokenDetails;
    return {
      ttft: first ?? Number.NaN,
      read: u.cacheReadTokens ?? 0,
      write: u.cacheWriteTokens ?? 0,
    };
  }

  // Warm the real prefix once, so every warm call below can read it
  const warmUp = await timed("Hello", null);
  console.log(`Prefix: about ${warmUp.read + warmUp.write} cached tokens on ${KERBIE_CHAT.model}`);

  const cold: number[] = [];
  const warm: number[] = [];
  let warmReads = 0;
  for (const [i, question] of QUESTIONS.entries()) {
    const c = await timed(question, `${stamp}-${i}`);
    const w = await timed(question, null);
    cold.push(c.ttft);
    warm.push(w.ttft);
    if (w.read > 0) warmReads++;
    console.log(
      `${String(i + 1).padStart(2)}. cold ${Math.round(c.ttft)} ms (write ${c.write}) · warm ${Math.round(w.ttft)} ms (read ${w.read})  ${question}`,
    );
  }

  const fmt = (values: number[], p: number) =>
    `${Math.round(percentile(values, p) ?? Number.NaN)} ms`;
  console.log(`\nCold: p50 ${fmt(cold, 50)}, p95 ${fmt(cold, 95)}`);
  console.log(`Warm: p50 ${fmt(warm, 50)}, p95 ${fmt(warm, 95)} (target p95 under 1,500 ms)`);
  console.log(`Warm calls that read the cache: ${warmReads}/${QUESTIONS.length}`);
  if (warmReads === 0) {
    console.error("No warm call read from the cache: something per-request is in the prefix.");
    code = 1;
  }
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
