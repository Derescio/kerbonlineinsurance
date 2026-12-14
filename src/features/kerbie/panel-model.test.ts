import type { UIMessage } from "ai";
import { describe, expect, it } from "vite-plus/test";

import { errorCode, messagesToSend, textOf } from "./panel-model";

// What the panel sends (7.2, decisions 8 and 20): the last 10 messages that can be sent, each with
// one text part. A reply without a signature (stopped, failed) or near the 2-hour limit stays on
// screen but is left out, with the question before it.

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const MIN = 60_000;

const user = (id: string, text = id): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});
const kerbie = (id: string, at: number | null, text = id): UIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "step-start" }, { type: "text", text, state: "done" }],
  ...(at === null ? {} : { metadata: { sig: "s".repeat(43), at } }),
});

describe("messagesToSend", () => {
  it("sends each message as one text part, with the signature on Kerbie's", () => {
    const out = messagesToSend([user("u1"), kerbie("a1", NOW - MIN), user("u2")], NOW);
    expect(out).toEqual([
      { id: "u1", role: "user", parts: [{ type: "text", text: "u1" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "text", text: "a1" }],
        metadata: { sig: "s".repeat(43), at: NOW - MIN },
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "u2" }] },
    ]);
  });

  it("an unsigned reply is left out but its question stays out too, and the new one is sent", () => {
    const out = messagesToSend([user("u1"), kerbie("a1", null), user("u2")], NOW);
    expect(out.map((m) => m.id)).toEqual(["u2"]);
  });

  it("replies older than 1 h 55 min are left out with their question", () => {
    const out = messagesToSend(
      [
        user("u1"),
        kerbie("a1", NOW - 116 * MIN),
        user("u2"),
        kerbie("a2", NOW - 5 * MIN),
        user("u3"),
      ],
      NOW,
    );
    expect(out.map((m) => m.id)).toEqual(["u2", "a2", "u3"]);
  });

  it("at most the last 10 are sent and the last is the user's", () => {
    const history: UIMessage[] = [];
    for (let i = 0; i < 8; i++) history.push(user(`u${i}`), kerbie(`a${i}`, NOW - MIN));
    history.push(user("last"));
    const out = messagesToSend(history, NOW);
    expect(out).toHaveLength(9);
    expect(out[0]!.role).toBe("user");
    expect(out.at(-1)!.id).toBe("last");
  });

  it("drops a trailing reply, so the last is always the user's", () => {
    expect(messagesToSend([user("u1"), kerbie("a1", NOW)], NOW).map((m) => m.id)).toEqual(["u1"]);
  });
});

describe("errorCode", () => {
  it("reads the route's error code from the response body", () => {
    expect(errorCode(new Error('{"error":"bot_check"}'))).toBe("bot_check");
    expect(errorCode(new Error('{"error":"daily_limit"}'))).toBe("daily_limit");
    expect(errorCode(new Error('{"error":"unavailable"}'))).toBe("unavailable");
  });

  it("anything else is failed", () => {
    expect(errorCode(new Error("Something went wrong."))).toBe("failed");
    expect(errorCode(new Error('{"error":"made_up"}'))).toBe("failed");
    expect(errorCode(undefined)).toBe("failed");
  });
});

describe("textOf", () => {
  it("joins a message's text parts", () => {
    expect(textOf(kerbie("a", NOW, "Hello"))).toBe("Hello");
  });
});
