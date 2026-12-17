import type { UIMessageChunk } from "ai";
import { describe, expect, it } from "vite-plus/test";

import { displayParts } from "./display-parts";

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
      { type: "text-delta", id: "a", delta: "I'll look that up." },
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
    expect(text).toBe("I'll look that up.\n\nIt renews on 15 Mar 2027.");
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
