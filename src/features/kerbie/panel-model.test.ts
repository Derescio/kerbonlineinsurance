import type { UIMessage } from "ai";
import { describe, expect, it } from "vite-plus/test";

import type { KerbieDataPart } from "./display";
import { chipsFor, displayOf, errorCode, messagesToSend, textOf, withDecided } from "./panel-model";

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

describe("display parts (7.4, decision 13)", () => {
  const chip = (ref: string) => ({
    label: `From your policy · ${ref}`,
    href: `/account/policies/${ref}`,
    ref,
  });
  const policies: KerbieDataPart = {
    tool: "getMyPolicies",
    display: { kind: "policies", chips: [chip("KRB-482913"), chip("KRB-731044")] },
  };
  const documents: KerbieDataPart = {
    tool: "getMyDocuments",
    display: {
      kind: "documents",
      groups: [],
      chip: { label: "From your documents", href: "/account/documents", ref: null },
    },
  };

  it("displayOf reads data-kerbie parts only", () => {
    const message = {
      id: "a",
      role: "assistant",
      parts: [
        { type: "text", text: "Hi" },
        { type: "data-kerbie", id: "c1", data: policies },
        { type: "data-other", id: "c2", data: { x: 1 } },
      ],
    } as unknown as UIMessage;
    expect(displayOf(message)).toEqual([policies]);
  });

  it("chips filter to references in the reply", () => {
    expect(chipsFor([policies], "Your car policy KRB-482913 renews on 14 Mar 2027.")).toEqual([
      chip("KRB-482913"),
    ]);
  });

  it("no reference in the reply shows all of that part's chips", () => {
    expect(chipsFor([policies], "Your car policy renews on 14 Mar 2027.")).toEqual([
      chip("KRB-482913"),
      chip("KRB-731044"),
    ]);
  });

  it("a chip with no reference always shows, and a failed tool adds none", () => {
    expect(chipsFor([documents, { tool: "getMyClaims", display: null }], "Here they are.")).toEqual(
      [{ label: "From your documents", href: "/account/documents", ref: null }],
    );
  });

  it("the same chip from two steps shows once", () => {
    expect(chipsFor([policies, policies], "KRB-731044 renews soon.")).toEqual([chip("KRB-731044")]);
  });
});

// A tapped confirm card's result stays with its part, so a reload shows it (7.5, decision 9)
describe("withDecided", () => {
  it("writes the result onto that card's part only", () => {
    const card = (actionId: string) => ({
      type: "data-kerbie" as const,
      id: actionId,
      data: { tool: "addDriver", display: { kind: "action", actionId } },
    });
    const messages = [
      { id: "m1", role: "assistant" as const, parts: [card("a1"), card("a2")] },
      { id: "m2", role: "assistant" as const, parts: [card("a1")] },
    ] as unknown as UIMessage[];
    const decided = { result: "cancelled" as const, at: 5 };
    const after = withDecided(messages, "m1", "a1", decided);
    expect((after[0]!.parts[0] as { data: { decided?: unknown } }).data.decided).toEqual(decided);
    expect((after[0]!.parts[1] as { data: { decided?: unknown } }).data.decided).toBeUndefined();
    expect((after[1]!.parts[0] as { data: { decided?: unknown } }).data.decided).toBeUndefined();
  });
});
