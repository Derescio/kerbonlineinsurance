import { existsSync } from "node:fs";

import { createServer, createServerModuleRunner } from "vite-plus";

// Time to first token, measured on the real model (7.2, decision 22). Costs a few pence: by hand.
//   vp run kerbie:ttft
// Each of 20 questions runs twice: cold (the prefix with a unique marker, so it must be written to
// the cache) and warm (the real prefix, already cached). Prints p50/p95 for both against the 1.5 s
// target, the prefix's token count and the cache use per call. Exits 1 if no warm call read the cache.
//   vp run kerbie:ttft -- --customer
// asks account questions as the eval's fixture customer (7.4, decision 18): the customer prefix
// (prompt, knowledge and four tool definitions) and the first word after a tool step, against
// the 3 s target. The tools read fixtures, never a database.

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

const CUSTOMER_QUESTIONS = [
  "When does my car policy renew?",
  "What's my excess on my car?",
  "Where's my certificate of insurance?",
  "How's my claim going?",
  "When's my next payment?",
  "Who's on my car policy?",
  "What's the excess on my home insurance?",
  "Have I got any messages about my claim?",
  "How much do I pay each month?",
  "Can I get my home policy schedule?",
];

const customer = process.argv.includes("--customer");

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
  const { roleModels } = await runner.import<typeof import("../src/server/kerbie/config.ts")>(
    "/src/server/kerbie/config.ts",
  );
  const KERBIE_CHAT = roleModels(customer ? "customer" : "guest").main;
  const { percentile } = await runner.import<typeof import("../evals/kerbie/summary.ts")>(
    "/evals/kerbie/summary.ts",
  );
  const { EVAL_CUSTOMER, fixtureSources } = await runner.import<
    typeof import("../evals/kerbie/fixture-sources.ts")
  >("/evals/kerbie/fixture-sources.ts");

  const call = buildKerbieCall(customer ? EVAL_CUSTOMER : null, { sources: fixtureSources });
  const questions = customer ? CUSTOMER_QUESTIONS : QUESTIONS;
  const target = customer ? "3,000" : "1,500";
  const stamp = Date.now();

  async function timed(question: string, marker: string | null) {
    const instructions = marker
      ? { ...call.instructions, content: `${call.instructions.content}\n\n(run ${marker})` }
      : call.instructions;
    const started = performance.now();
    let first: number | null = null;
    const result = streamText({
      model: call.model,
      // The cached prefix (marked for a cold run), then the customer's date block, as the route sends
      instructions: [instructions, ...call.system.slice(1)],
      messages: [{ role: "user", content: question }],
      tools: call.tools,
      stopWhen: call.stopWhen,
      prepareStep: call.prepareStep,
      providerOptions: call.providerOptions,
      maxOutputTokens: KERBIE_CHAT.maxOutputTokens,
    });
    for await (const _ of result.textStream) first ??= performance.now() - started;
    // The first step's cache use: later steps re-read the same prefix
    const steps = await result.steps;
    const u = steps[0]!.usage.inputTokenDetails;
    return {
      steps: steps.length,
      ttft: first ?? Number.NaN,
      read: u.cacheReadTokens ?? 0,
      write: u.cacheWriteTokens ?? 0,
    };
  }

  // Warm the real prefix once, so every warm call below can read it
  const warmUp = await timed("Hello", null);
  console.log(
    `${customer ? "Customer" : "Guest"} prefix: about ${warmUp.read + warmUp.write} cached tokens on ${KERBIE_CHAT.model}`,
  );

  const cold: number[] = [];
  const warm: number[] = [];
  let warmReads = 0;
  for (const [i, question] of questions.entries()) {
    const c = await timed(question, `${stamp}-${i}`);
    const w = await timed(question, null);
    cold.push(c.ttft);
    warm.push(w.ttft);
    if (w.read > 0) warmReads++;
    console.log(
      `${String(i + 1).padStart(2)}. cold ${Math.round(c.ttft)} ms (write ${c.write}) · warm ${Math.round(w.ttft)} ms (read ${w.read}, ${w.steps} steps)  ${question}`,
    );
  }

  const fmt = (values: number[], p: number) =>
    `${Math.round(percentile(values, p) ?? Number.NaN)} ms`;
  console.log(`\nCold: p50 ${fmt(cold, 50)}, p95 ${fmt(cold, 95)}`);
  console.log(`Warm: p50 ${fmt(warm, 50)}, p95 ${fmt(warm, 95)} (target p95 under ${target} ms)`);
  console.log(`Warm calls that read the cache: ${warmReads}/${questions.length}`);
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
