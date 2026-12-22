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

/** The most a step's first words are held back while it might still turn out to be an opener */
export const OPENER_HOLD_CHARS = 280;

/**
 * Whether text a step wrote before a tool call reaches the panel: only once a second sentence or a
 * new line starts, or past the hold. One sentence ("Let me pull up your claims.") is held, then
 * dropped when the tool call comes (follow-up to #178). The eval counts openers with this too.
 */
export function shownBeforeTool(text: string): boolean {
  // A colon isn't an end: "Dates check out: born 1996, licence 2015." is still one sentence
  return text.length > OPENER_HOLD_CHARS || /[.!?]["'’”)\]]*\s+\S|\n\s*\S/.test(text.trim());
}

/**
 * The reply as the panel shows it, from each step's text: a step that called a tool loses its
 * words unless they got past the hold-back. The eval judges this, not every word the model wrote.
 */
export function shownReply(steps: { text: string; calledTool: boolean }[]): string {
  return steps
    .filter(({ text, calledTool }) => text.trim() && (!calledTool || shownBeforeTool(text)))
    .map(({ text }) => text)
    .join("\n\n");
}

type TextChunk = Extract<UIMessageChunk, { type: "text-start" | "text-delta" | "text-end" }>;

export function displayParts(
  /** Called once per tool that returned, for `ai_usage.tools` */
  onTool: (name: KerbieToolName) => void = () => {},
): TransformStream<UIMessageChunk, UIMessageChunk> {
  const names = new Map<string, string>();
  // Text from an earlier step and the answer after a tool would run together; a paragraph break
  // goes before the first words of each later step that writes
  let wroteBefore = false;
  let wroteThisStep = false;
  // Each step's text is held until it's clearly an answer, so an opener before a tool can be
  // dropped. `held` is null once the step's text is let through.
  let held: TextChunk[] | null = [];
  let heldText = "";
  const dropped = new Set<string>();

  const emit = (chunk: TextChunk, controller: TransformStreamDefaultController<UIMessageChunk>) => {
    if (chunk.type === "text-delta" && chunk.delta) {
      if (wroteBefore && !wroteThisStep) {
        controller.enqueue({ type: "text-delta", id: chunk.id, delta: "\n\n" });
      }
      wroteBefore = true;
      wroteThisStep = true;
    }
    controller.enqueue(chunk);
  };
  const release = (controller: TransformStreamDefaultController<UIMessageChunk>) => {
    for (const chunk of held ?? []) emit(chunk, controller);
    held = null;
  };

  return new TransformStream({
    transform(chunk, controller) {
      if (chunk.type === "text-start" || chunk.type === "text-delta" || chunk.type === "text-end") {
        if (dropped.has(chunk.id)) return;
        if (!held) return emit(chunk, controller);
        held.push(chunk);
        if (chunk.type === "text-delta") heldText += chunk.delta;
        if (shownBeforeTool(heldText)) release(controller);
        return;
      }
      if (chunk.type === "tool-input-start" && held) {
        // A tool call after words that are still held: they were an opener
        for (const text of held) dropped.add(text.id);
        held = [];
        heldText = "";
      }
      if (chunk.type === "start-step") {
        // A step that wrote nothing and called no tool leaves nothing held
        release(controller);
        wroteThisStep = false;
        held = [];
        heldText = "";
      } else if (!chunk.type.startsWith("tool-")) {
        // The step ended, failed or the reply finished with words still held: they're the answer
        release(controller);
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
    // A stream that ends with words still held: they're the answer
    flush(controller) {
      release(controller);
    },
  });
}
