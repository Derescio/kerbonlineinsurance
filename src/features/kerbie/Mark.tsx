// Kerbie's mark (Figma 187:2857): a marker-lime pill whose shape follows what Kerbie is doing.
// Idle and Listening are pills, Thinking a dot, Answering a wider pill, Calm a stone pill.

export type MarkState = "idle" | "listening" | "thinking" | "answering" | "calm";

export function Mark({ state }: { state: MarkState }) {
  return <span className="kerbie-mark" data-state={state} aria-hidden="true" />;
}
