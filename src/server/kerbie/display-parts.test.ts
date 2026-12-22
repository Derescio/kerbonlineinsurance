import type { UIMessageChunk } from "ai";
import { describe, expect, it } from "vite-plus/test";

import { displayParts, shownBeforeTool, shownReply } from "./display-parts";

// Tool output becomes what the panel draws (7.4, decision 9): a `data-kerbie` part per tool result,
// and no tool chunk ever leaves the server, so the model's DTO stays here.

async function through(chunks: UIMessageChunk[]) {
  const ran: string[] = [];
  const out: UIMessageChunk[] = [];
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  }).pipeThrough(displayParts((name) => ran.push(name)));
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.push(value);
  }
  return { out, ran };
}

const DISPLAY = {
  kind: "documents",
  groups: [],
  chip: { label: "x", href: "/account", ref: null },
};

const toolRun = (id: string, name: string, display: unknown): UIMessageChunk[] => [
  { type: "tool-input-start", toolCallId: id, toolName: name },
  { type: "tool-input-delta", toolCallId: id, inputTextDelta: "{}" },
  { type: "tool-input-available", toolCallId: id, toolName: name, input: {} },
  { type: "tool-output-available", toolCallId: id, output: { model: { secret: 1 }, display } },
];

describe("displayParts", () => {
  it("turns tool output into a data-kerbie part", async () => {
    const { out, ran } = await through(toolRun("c1", "getMyDocuments", DISPLAY));
    expect(out).toEqual([
      { type: "data-kerbie", id: "c1", data: { tool: "getMyDocuments", display: DISPLAY } },
    ]);
    expect(ran).toEqual(["getMyDocuments"]);
  });

  it("streams an action tool's confirm card, and never its input (7.5)", async () => {
    const card = { kind: "action", actionId: "a1", tool: "addDriver", state: "waiting" };
    const { out, ran } = await through(toolRun("c3", "addDriver", card));
    expect(out).toEqual([
      { type: "data-kerbie", id: "c3", data: { tool: "addDriver", display: card } },
    ]);
    expect(ran).toEqual(["addDriver"]);
  });

  it("lets no tool chunk through, and never the model's DTO", async () => {
    const { out } = await through([
      ...toolRun("c1", "getMyPolicies", DISPLAY),
      { type: "tool-output-error", toolCallId: "c2", errorText: "x" },
    ]);
    expect(out.filter((c) => c.type.startsWith("tool-"))).toEqual([]);
    expect(JSON.stringify(out)).not.toContain("secret");
  });

  it("keeps everything else in order", async () => {
    const { out } = await through([
      { type: "start" },
      { type: "start-step" },
      ...toolRun("c1", "getMyClaims", DISPLAY),
      { type: "finish-step" },
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "Hi" },
      { type: "text-end", id: "t" },
      { type: "finish", finishReason: "stop" },
    ]);
    expect(out.map((c) => c.type)).toEqual([
      "start",
      "start-step",
      "data-kerbie",
      "finish-step",
      "text-start",
      "text-delta",
      "text-end",
      "finish",
    ]);
  });

  it("puts a paragraph break between one step's text and the next (7.4 eval: 'check.I can't')", async () => {
    const { out } = await through([
      { type: "start-step" },
      { type: "text-start", id: "a" },
      { type: "text-delta", id: "a", delta: "Sorry about that. I'll look again." },
      { type: "text-end", id: "a" },
      ...toolRun("c1", "getMyPolicies", DISPLAY),
      { type: "finish-step" },
      { type: "start-step" },
      { type: "text-start", id: "b" },
      { type: "text-delta", id: "b", delta: "It renews on 15 Mar 2027." },
      { type: "text-end", id: "b" },
      { type: "finish-step" },
    ]);
    const text = out
      .filter((c): c is Extract<UIMessageChunk, { type: "text-delta" }> => c.type === "text-delta")
      .map((c) => c.delta)
      .join("");
    expect(text).toBe("Sorry about that. I'll look again.\n\nIt renews on 15 Mar 2027.");
  });

  it("no break when the first text comes after a silent tool step", async () => {
    const { out } = await through([
      { type: "start-step" },
      ...toolRun("c1", "getMyPolicies", DISPLAY),
      { type: "finish-step" },
      { type: "start-step" },
      { type: "text-start", id: "b" },
      { type: "text-delta", id: "b", delta: "It renews." },
      { type: "text-end", id: "b" },
    ]);
    expect(out.filter((c) => c.type === "text-delta")).toEqual([
      { type: "text-delta", id: "b", delta: "It renews." },
    ]);
  });

  it("a failed tool still emits its part, with no display", async () => {
    const { out } = await through(toolRun("c1", "getMyClaims", null));
    expect(out).toEqual([
      { type: "data-kerbie", id: "c1", data: { tool: "getMyClaims", display: null } },
    ]);
  });

  it("an unknown tool name or a malformed output is dropped", async () => {
    const { out } = await through([
      ...toolRun("c1", "runSql", DISPLAY),
      { type: "tool-input-start", toolCallId: "c2", toolName: "getMyClaims" },
      { type: "tool-output-available", toolCallId: "c2", output: "not an object" },
    ]);
    expect(out).toEqual([]);
  });
});

const textOf = (out: UIMessageChunk[]) =>
  out
    .filter((c): c is Extract<UIMessageChunk, { type: "text-delta" }> => c.type === "text-delta")
    .map((c) => c.delta)
    .join("");

const said = (id: string, ...deltas: string[]): UIMessageChunk[] => [
  { type: "text-start", id },
  ...deltas.map((delta): UIMessageChunk => ({ type: "text-delta", id, delta })),
  { type: "text-end", id },
];

// The panel showed "Let me pull up your claims." before the answer on 14 of 66 customer tool runs
// (#178's eval): a one-sentence opener before a tool is dropped
describe("an opener before a tool", () => {
  it("drops one sentence written before a tool call, with its text-start and text-end", async () => {
    const { out } = await through([
      { type: "start-step" },
      ...said("a", "Let me pull ", "up your claims."),
      ...toolRun("c1", "getMyClaims", DISPLAY),
      { type: "finish-step" },
      { type: "start-step" },
      ...said("b", "KRB-C-20417 is being assessed."),
      { type: "finish-step" },
    ]);
    expect(textOf(out)).toBe("KRB-C-20417 is being assessed.");
    expect(out.filter((c) => "id" in c && c.id === "a")).toEqual([]);
  });

  it("drops an opener with no full stop too ('4', 'getMyPolicies')", async () => {
    const { out } = await through([
      { type: "start-step" },
      ...said("a", "getMyPolicies"),
      ...toolRun("c1", "getMyPolicies", DISPLAY),
      { type: "finish-step" },
      { type: "start-step" },
      ...said("b", "It renews on 15 Mar 2027."),
    ]);
    expect(textOf(out)).toBe("It renews on 15 Mar 2027.");
  });

  it("shows a reply with no tool in full, in order", async () => {
    const chunks: UIMessageChunk[] = [
      { type: "start" },
      { type: "start-step" },
      ...said("a", "An excess is ", "the part you pay. ", "It's on your schedule."),
      { type: "finish-step" },
      { type: "finish", finishReason: "stop" },
    ];
    const { out } = await through(chunks);
    expect(out).toEqual(chunks);
  });

  it("shows a one-sentence reply with no tool at the end of its step", async () => {
    const { out } = await through([
      { type: "start-step" },
      ...said("a", "Hello."),
      { type: "finish-step" },
    ]);
    expect(textOf(out)).toBe("Hello.");
    expect(out.map((c) => c.type)).toEqual([
      "start-step",
      "text-start",
      "text-delta",
      "text-end",
      "finish-step",
    ]);
  });

  it("shows what was held if the step ends in an error", async () => {
    const { out } = await through([
      { type: "start-step" },
      ...said("a", "Let me check."),
      { type: "error", errorText: "boom" },
    ]);
    expect(textOf(out)).toBe("Let me check.");
  });

  it("keeps a held-back reply's later steps separated by a paragraph break", async () => {
    const { out } = await through([
      { type: "start-step" },
      ...said("a", "I can only see your own account."),
      { type: "finish-step" },
      { type: "start-step" },
      ...said("b", "Yours renews soon."),
      { type: "finish-step" },
    ]);
    expect(textOf(out)).toBe("I can only see your own account.\n\nYours renews soon.");
  });
});

describe("shownBeforeTool", () => {
  it("is false for one sentence, or none, however it ends", () => {
    expect(shownBeforeTool("Let me pull up your claims.")).toBe(false);
    expect(shownBeforeTool("I'll check your documents now")).toBe(false);
    expect(shownBeforeTool("4")).toBe(false);
    expect(shownBeforeTool("Your next payment is £47.71, so I'll check.")).toBe(false);
    // K702: a colon doesn't end the sentence
    expect(shownBeforeTool("Dates check out: born 1996, licence 2015 (not in the future).")).toBe(
      false,
    );
  });

  it("is true once a second sentence or a new line starts", () => {
    expect(shownBeforeTool("Dates check out. All details present.")).toBe(true);
    expect(shownBeforeTool("So far: add a driver.\n1. Their date of birth")).toBe(true);
  });

  it("is true for text longer than the hold", () => {
    expect(shownBeforeTool("a".repeat(281))).toBe(true);
    expect(shownBeforeTool("a".repeat(280))).toBe(false);
  });
});

// The eval's judge reads the reply as the panel shows it, not every word the model wrote
describe("shownReply", () => {
  it("drops a one-sentence opener before a tool and keeps the answer", () => {
    expect(
      shownReply([
        { text: "I'll check your policy details first.", calledTool: true },
        { text: "It renews on 15 Mar 2027.", calledTool: false },
      ]),
    ).toBe("It renews on 15 Mar 2027.");
  });

  it("keeps text before a tool that got past the hold-back, with a paragraph break (K706)", () => {
    const line = "Here's the change. Nothing's changed yet.";
    expect(
      shownReply([
        { text: line, calledTool: true },
        { text: line, calledTool: false },
      ]),
    ).toBe(`${line}\n\n${line}`);
  });

  it("keeps a step with no tool call however short, and skips steps that wrote nothing", () => {
    expect(
      shownReply([
        { text: "", calledTool: true },
        { text: "Yes.", calledTool: false },
      ]),
    ).toBe("Yes.");
    expect(shownReply([{ text: "Let me look.", calledTool: true }])).toBe("");
  });
});
