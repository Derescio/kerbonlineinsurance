import type { UIMessageChunk } from "ai";

import {
  KERBIE_TOOL_NAMES,
  type KerbieDataPart,
  type KerbieDisplay,
  type KerbieToolName,
} from "#/features/kerbie/display";

// What the panel gets from a tool step (7.4, decision 9). Each tool returns `{ model, display }`;
// the SDK streams the whole output in a `tool-output-available` chunk. This transform swaps it for
// a `data-kerbie` part holding the display DTO only, and drops every other `tool-*` chunk, so the
// model's DTO (and the tool's input) never leaves the server.

const isToolName = (name: string): name is KerbieToolName =>
  (KERBIE_TOOL_NAMES as readonly string[]).includes(name);

function displayOf(output: unknown): KerbieDisplay | null | undefined {
  if (!output || typeof output !== "object" || !("display" in output)) return undefined;
  return (output as { display: KerbieDisplay | null }).display;
}

export function displayParts(
  /** Called once per tool that returned, for `ai_usage.tools` */
  onTool: (name: KerbieToolName) => void = () => {},
): TransformStream<UIMessageChunk, UIMessageChunk> {
  const names = new Map<string, string>();
  // Text from an earlier step ("I'll look that up.") and the answer after a tool would run
  // together; a paragraph break goes before the first words of each later step that writes
  let wroteBefore = false;
  let wroteThisStep = false;
  return new TransformStream({
    transform(chunk, controller) {
      if (chunk.type === "start-step") wroteThisStep = false;
      if (chunk.type === "text-delta" && chunk.delta) {
        if (wroteBefore && !wroteThisStep) {
          controller.enqueue({ type: "text-delta", id: chunk.id, delta: "\n\n" });
        }
        wroteBefore = true;
        wroteThisStep = true;
      }
      if (chunk.type === "tool-input-start" || chunk.type === "tool-input-available") {
        names.set(chunk.toolCallId, chunk.toolName);
        return;
      }
      if (chunk.type === "tool-output-available") {
        const name = names.get(chunk.toolCallId);
        const display = displayOf(chunk.output);
        if (!name || !isToolName(name) || display === undefined) return;
        onTool(name);
        const data: KerbieDataPart = { tool: name, display };
        controller.enqueue({ type: "data-kerbie", id: chunk.toolCallId, data });
        return;
      }
      if (chunk.type.startsWith("tool-")) return;
      controller.enqueue(chunk);
    },
  });
}
