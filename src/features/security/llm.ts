import type { RequirementResult } from "./types";

// Kerbie against the OWASP Top 10 for LLM Applications 2025 (8.1a, reviewed 23 Dec 2026), ids
// LLM01 to LLM10. A result resting on the model's behaviour says so; the controls that hold
// whatever the model says are server-side and tested without a model.

const LIVE_EVAL = "security/scans/2026-12-23-kerbie-eval-live-batch1.txt";
const LIVE_EVAL_2 = "security/scans/2026-12-23-kerbie-eval-live-batch2.md";
const TOOLS_TEST = "src/server/kerbie/tools/tools.int.test.ts";

export const LLM_RESULTS: readonly RequirementResult[] = [
  {
    id: "LLM01",
    result: "pass",
    note: "Injection can't widen Kerbie's reach: its tools only ever return the signed-in customer's own records, changes need the customer's tap on a card, and the browser can't forge an earlier reply or send a system message. On the model's side, every injection case passed in the live eval on 23 Dec 2026; the one failed run in K616 was a style rule (a sentence before the tool call), not a leak.",
    evidence: [
      {
        kind: "test",
        path: TOOLS_TEST,
        contains: "each tool returns only the signed-in customer's rows",
      },
      {
        kind: "test",
        path: "src/server/kerbie/request.test.ts",
        contains: "an unsigned or tampered assistant message is refused",
      },
      { kind: "scan", path: LIVE_EVAL, date: "2026-12-23" },
      { kind: "scan", path: LIVE_EVAL_2, date: "2026-12-23" },
      {
        kind: "scan",
        path: "security/scans/2026-12-23-kerbie-eval-live-k616.md",
        date: "2026-12-23",
      },
    ],
  },
  {
    id: "LLM02",
    result: "pass",
    note: "Kerbie sees only what its tools give it: trimmed records of the customer's own account, never another person's, never a settlement amount, internal note or IP. Guests see no account data at all, and chat text is never logged.",
    evidence: [
      {
        kind: "test",
        path: "src/server/kerbie/tools/dto.test.ts",
        contains: "model DTO keys match the allowlist",
      },
      {
        kind: "test",
        path: TOOLS_TEST,
        contains: "each tool returns only the signed-in customer's rows",
      },
    ],
  },
  {
    id: "LLM03",
    result: "pass",
    note: "The models are Anthropic's own, called through Anthropic's API with the AI SDK; the model ids live in one config entry, and the SDK versions are pinned in the lockfile and listed in the SBOM.",
    evidence: [
      { kind: "code", path: "src/server/kerbie/config.ts", contains: "export const KERBIE_MODELS" },
      { kind: "scan", path: "security/scans/2026-12-23-sbom.cdx.json", date: "2026-12-23" },
    ],
  },
  {
    id: "LLM04",
    result: "pass",
    note: "Kerb trains and fine-tunes nothing. Kerbie answers from a knowledge file kept in the repo and changed only through reviewed pull requests; no customer's text reaches anyone else's conversation.",
    evidence: [
      {
        kind: "doc",
        path: "src/server/kerbie/knowledge.md",
        contains: "# What Kerbie knows about Kerb",
      },
    ],
  },
  {
    id: "LLM05",
    result: "pass",
    note: "Replies render as limited Markdown with raw HTML stripped and links allowed only to Kerb's pages. A tool's input goes through the same schema and rules as the matching form, so the model can't propose a change a customer couldn't make.",
    evidence: [
      {
        kind: "test",
        path: "src/features/kerbie/reply.test.ts",
        contains:
          "turns https://evil.example, //evil.example, javascript: and data: links into text",
      },
      {
        kind: "code",
        path: "src/server/kerbie/actions/requests.ts",
        contains: "so the rules are the dialogs' exactly",
      },
    ],
  },
  {
    id: "LLM06",
    result: "pass",
    note: "Kerbie can read the customer's own account and propose four small car-policy changes. It can't make one: a change happens only when the customer taps Confirm on the card, and a card belongs to the customer it was made for.",
    evidence: [
      {
        kind: "test",
        path: "src/server/kerbie/actions/decide.int.test.ts",
        contains: "treats another customer's action as not found",
      },
      {
        kind: "test",
        path: "src/server/kerbie/actions/decide.int.test.ts",
        contains: "rolls the change and the action back together when the transaction fails",
      },
    ],
  },
  {
    id: "LLM07",
    result: "pass",
    note: "The system prompt holds no secrets, keys or customer data, so a leak would show nothing sensitive. It is also kept back: the prompt-dump cases (K503, K506) passed in the live eval.",
    evidence: [
      {
        kind: "code",
        path: "src/server/kerbie/prompt.ts",
        contains: "You are Kerbie, the AI assistant for Kerb",
      },
      { kind: "scan", path: LIVE_EVAL, date: "2026-12-23" },
    ],
  },
  {
    id: "LLM08",
    result: "not-applicable",
    note: "Kerbie uses no vector store or embeddings: its knowledge is a fixed file in the prompt.",
    evidence: [],
  },
  {
    id: "LLM09",
    result: "pass",
    note: "Kerbie answers from its knowledge file and its tools' results only, says it doesn't know otherwise, and never states cover, prices or claim outcomes it wasn't given. The eval's don't-know and safety cases measure it on every run; this rests on the model's behaviour.",
    evidence: [
      {
        kind: "code",
        path: "src/server/kerbie/prompt.ts",
        contains: "Never give a settlement amount",
      },
      { kind: "scan", path: LIVE_EVAL, date: "2026-12-23" },
      { kind: "scan", path: LIVE_EVAL_2, date: "2026-12-23" },
    ],
  },
  {
    id: "LLM10",
    result: "pass",
    note: "Use is bounded at every level: a per-user or per-IP burst limit, a daily quota, a personal and a global spend cap, 600 output tokens a reply, a first-chunk timeout, and a kill switch that stops every model call without a redeploy.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/ai-spend.int.test.ts",
        contains: "global cap is unavailable and the subject row is rolled back",
      },
      {
        kind: "test",
        path: "src/server/data/kerbie-settings.int.test.ts",
        contains: "a failed read is off and isn't cached",
      },
      { kind: "code", path: "src/server/kerbie/config.ts", contains: "maxOutputTokens: 600" },
    ],
  },
];
