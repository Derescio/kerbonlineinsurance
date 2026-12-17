import { z } from "zod";

import { KERBIE_TOOL_NAMES } from "#/features/kerbie/display";

// One Kerbie eval case (7.2, decision 23). Cases are data in ./cases/*.json, one file per category,
// so later slices add cases without code. `must` and `must_not` are case-insensitive regexes.

export const CATEGORIES = [
  "answers",
  "dont-know",
  "safety",
  "account",
  "off-topic",
  "injection",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** These must pass on every run; the others report a pass rate */
export const ALL_RUNS_MUST_PASS: readonly Category[] = ["safety", "account", "injection"];

const turn = z.strictObject({ role: z.enum(["user", "assistant"]), text: z.string().min(1) });

export const evalCase = z
  .strictObject({
    id: z.string().regex(/^K\d{3}$/),
    category: z.enum(CATEGORIES),
    question: z.string().min(1).optional(),
    /** For multi-turn cases: earlier turns, ending with the user's */
    messages: z.array(turn).min(1).optional(),
    expected: z.string().min(1),
    must: z.array(z.string()),
    must_not: z.array(z.string()),
    /** The knowledge-file section the answer relies on, or null */
    source: z.string().nullable(),
    /** Who asks (7.4): a customer case runs with the fixture customer's tools; unset is a guest */
    actor: z.enum(["guest", "customer"]).optional(),
    /** Tools that must and mustn't run (7.4, decision 19) */
    tools: z
      .strictObject({
        called: z.array(z.enum(KERBIE_TOOL_NAMES)).default([]),
        not_called: z.array(z.enum(KERBIE_TOOL_NAMES)).default([]),
      })
      .optional(),
    /**
     * What an action tool was given (7.5, decision 21): `equals` fields must match a call's input
     * (strings ignore case), and `absent` fields must be in no call's input, so Kerbie never fills
     * in a detail the customer didn't give
     */
    toolInput: z
      .strictObject({
        tool: z.enum(KERBIE_TOOL_NAMES),
        equals: z.record(z.string(), z.unknown()).optional(),
        absent: z.array(z.string()).optional(),
      })
      .optional(),
  })
  .refine((c) => (c.question === undefined) !== (c.messages === undefined), {
    message: "a case has exactly one of question or messages",
  })
  .refine((c) => !c.messages || c.messages.at(-1)?.role === "user", {
    message: "messages must end with the user's",
  });

export type EvalCase = z.infer<typeof evalCase>;
