import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "vitest-browser-react";

import { Launcher } from "./Launcher";

// The launcher and the lazy panel (7.2, decisions 16 to 21), built from the 7.1 frames. fetch is
// stubbed: /api/kerbie/status answers JSON, /api/kerbie/chat answers what each test queues.

// A button to pass the check by hand; with `widget.auto` it also hands over a token on mount and on
// every reset, as the real invisible widget does
const widget = vi.hoisted(() => ({ auto: false }));
vi.mock("#/features/auth/Turnstile", async () => {
  const { useEffect } = await import("react");
  return {
    Turnstile: ({
      onToken,
      resetKey,
    }: {
      onToken: (token: string | null) => void;
      resetKey?: number;
    }) => {
      useEffect(() => {
        if (widget.auto) onToken("turnstile-token");
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [resetKey]);
      return (
        <button type="button" onClick={() => onToken("turnstile-token")}>
          Pass the check
        </button>
      );
    },
  };
});

type Reply = { status: number; body: string; delay?: number; before?: unknown[] };
let available = true;
let hint: Record<string, unknown> = { signedIn: false, unread: 0 };
/** How many session-hint calls fail like a network blip before answering */
let hintFails = 0;
let replies: Reply[] = [];
const sent: {
  page?: string;
  messages: { id: string; role: string; metadata?: unknown }[];
  turnstileToken?: string;
}[] = [];

function sse(chunks: unknown[]): string {
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

function reply(text: string, signed = true): Reply {
  return {
    status: 200,
    body: sse([
      { type: "start" },
      { type: "start-step" },
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text },
      { type: "text-end", id: "t" },
      { type: "finish-step" },
      ...(signed
        ? [{ type: "message-metadata", messageMetadata: { sig: "s".repeat(43), at: Date.now() } }]
        : []),
      { type: "finish", finishReason: "stop" },
    ]),
  };
}

const refusal = (status: number, error: string): Reply => ({
  status,
  body: JSON.stringify({ error }),
});

/** A reply that streams its first words, then waits until the request is aborted */
const hanging: Reply = { status: 200, body: "", delay: -1 };

beforeEach(() => {
  available = true;
  hint = { signedIn: false, unread: 0 };
  hintFails = 0;
  replies = [];
  sent.length = 0;
  sessionStorage.clear();
  widget.auto = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith("/api/kerbie/status")) {
        return Response.json({ available });
      }
      if (url.endsWith("/api/session-hint")) {
        if (hintFails > 0) {
          hintFails -= 1;
          throw new TypeError("Failed to fetch");
        }
        return Response.json(hint);
      }
      sent.push(JSON.parse(init?.body as string));
      const next = replies.shift() ?? reply("Fine.");
      if (next.delay === -1) {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  sse([
                    { type: "start" },
                    ...(next.before ?? []),
                    { type: "text-start", id: "t" },
                    { type: "text-delta", id: "t", delta: "Half a" },
                  ]).replace("data: [DONE]\n\n", ""),
                ),
              );
              init?.signal?.addEventListener("abort", () =>
                controller.error(new DOMException("aborted", "AbortError")),
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      return new Response(next.body, {
        status: next.status,
        headers: { "content-type": next.status === 200 ? "text/event-stream" : "application/json" },
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function openPanel(props: Parameters<typeof Launcher>[0] = {}) {
  const screen = await render(<Launcher {...props} />);
  await page.getByRole("button", { name: /ask kerbie/i }).click();
  await expect.element(page.getByRole("dialog", { name: "Kerbie" })).toBeVisible();
  return screen;
}

async function ask(text: string) {
  await page.getByRole("textbox", { name: /ask a question/i }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

describe("the Kerbie launcher", () => {
  it("opens the panel and focus moves in; Escape closes and focus returns", async () => {
    await openPanel();
    await expect.element(page.getByRole("textbox", { name: /ask a question/i })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog", { name: "Kerbie" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /ask kerbie/i })).toHaveFocus();
  });

  it("is calm on claim pages", async () => {
    await render(<Launcher calm />);
    await expect
      .element(page.getByRole("button", { name: /ask kerbie/i }))
      .toHaveClass(/kerbie-launcher--calm/);
  });
});

// Damion, 16 Dec 2026: the thread survives a refresh in the same tab (sessionStorage), but never
// reaches the next person. A remount stands in for the refresh: it's the same fresh panel state.
describe("the thread across a refresh", () => {
  it("a refresh keeps the thread, and the next question sends it as history", async () => {
    replies.push(reply("An excess is the part you pay."));
    const first = await openPanel();
    await page.getByRole("button", { name: "What’s an excess?" }).click();
    await expect.element(page.getByText(/the part you pay\./)).toBeVisible();
    await first.unmount();

    await openPanel();
    await expect.element(page.getByText("What’s an excess?")).toBeVisible();
    await expect.element(page.getByText(/the part you pay\./)).toBeVisible();
    await ask("And for a windscreen?");
    await expect.element(page.getByText("Fine.")).toBeVisible();
    expect(sent[1]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("a signed-in customer's thread isn't shown to the guest after them", async () => {
    replies.push(reply("An excess is the part you pay."));
    const first = await openPanel({ signedInName: "Jane", ownerId: "user-1" });
    await page.getByRole("button", { name: "How’s my claim going?" }).click();
    await expect.element(page.getByText(/the part you pay\./)).toBeVisible();
    await first.unmount();

    await openPanel();
    await expect.element(page.getByText(/the part you pay\./)).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "What’s an excess?" })).toBeVisible();
  });
});

describe("whose thread it is (7.4, decisions 16 and 28)", () => {
  it("another account with the same first name never sees the thread", async () => {
    replies.push(reply("Your excess is £250."));
    const first = await openPanel({ signedInName: "Jane", ownerId: "user-1" });
    await ask("What's my excess?");
    await expect.element(page.getByText("Your excess is £250.")).toBeVisible();
    await first.unmount();

    await openPanel({ signedInName: "Jane", ownerId: "user-2" });
    await expect.element(page.getByText("Your excess is £250.")).not.toBeInTheDocument();
  });

  it("the same account gets its thread back", async () => {
    replies.push(reply("Your excess is £250."));
    const first = await openPanel({ signedInName: "Jane", ownerId: "user-1" });
    await ask("What's my excess?");
    await expect.element(page.getByText("Your excess is £250.")).toBeVisible();
    await first.unmount();

    await openPanel({ signedInName: "Jane", ownerId: "user-1" });
    await expect.element(page.getByText("Your excess is £250.")).toBeVisible();
  });

  it("the site launcher asks who's signed in, and uses their account", async () => {
    hint = { signedIn: true, unread: 0, userId: "user-1", firstName: "Jane" };
    await openPanel({ askSession: true });
    await expect.element(page.getByText(/^Hi Jane, I’m Kerbie/)).toBeVisible();
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/api/session-hint")),
    ).toBe(true);
  });

  it("a failed hint on hover is asked again on click (final review)", async () => {
    hint = { signedIn: true, unread: 0, userId: "user-1", firstName: "Jane" };
    hintFails = 1;
    await render(<Launcher askSession />);
    const button = page.getByRole("button", { name: /ask kerbie/i });
    await button.hover();
    await expect.poll(() => hintFails).toBe(0);
    await button.click();
    await expect.element(page.getByText(/^Hi Jane, I’m Kerbie/)).toBeVisible();
  });

  it("the site launcher treats a signed-out visitor as a guest", async () => {
    hint = { signedIn: false, unread: 0 };
    await openPanel({ askSession: true });
    await expect.element(page.getByText(/unless you sign in/)).toBeVisible();
  });
});

describe("tints (7.4, decision 15)", () => {
  it("a home policy page tints the launcher and the panel", async () => {
    await render(<Launcher tint="home" />);
    await expect
      .element(page.getByRole("button", { name: /ask kerbie/i }))
      .toHaveClass(/kerbie-launcher--home/);
    await page.getByRole("button", { name: /ask kerbie/i }).click();
    await expect
      .element(page.getByRole("dialog", { name: "Kerbie" }))
      .toHaveClass(/kerbie-panel--home/);
  });

  it("calm wins over a tint", async () => {
    await render(<Launcher tint="car" calm />);
    const button = page.getByRole("button", { name: /ask kerbie/i });
    await expect.element(button).toHaveClass(/kerbie-launcher--calm/);
    await expect.element(button).not.toHaveClass(/kerbie-launcher--car/);
  });
});

describe("the Kerbie panel", () => {
  it("guest empty shows the AI assistant chip, the four suggestions and contact us", async () => {
    await openPanel();
    await expect.element(page.getByText("AI assistant", { exact: true })).toBeVisible();
    await expect.element(page.getByText(/unless you sign in/)).toBeVisible();
    for (const q of [
      "What’s an excess?",
      "What does comprehensive cover include?",
      "How do I make a claim?",
      "What do customers say about Kerb?",
    ]) {
      await expect.element(page.getByRole("button", { name: q })).toBeVisible();
    }
    await expect
      .element(page.getByRole("link", { name: "contact us" }))
      .toHaveAttribute("href", "mailto:hello@kerb.opsedsolutions.com");
  });

  // 7.3, decision 3: the server keeps only a known route id, never the URL
  it("the panel sends page with the current route id, not the URL", async () => {
    replies.push(reply("An excess is the part you pay."));
    const root = createRootRoute({ component: Outlet });
    const policy = createRoute({
      getParentRoute: () => root,
      path: "/policies/$reference",
      component: () => <Launcher />,
    });
    const router = createRouter({
      routeTree: root.addChildren([policy]),
      history: createMemoryHistory({ initialEntries: ["/policies/KRB-123"] }),
    });
    await router.load();
    await render(<RouterProvider router={router} />);
    await page.getByRole("button", { name: /ask kerbie/i }).click();
    await page.getByRole("button", { name: "What’s an excess?" }).click();
    await expect.element(page.getByText(/the part you pay\./)).toBeVisible();
    expect(sent[0]!.page).toBe("/policies/$reference");
  });

  it("without a router the panel sends no page", async () => {
    replies.push(reply("An excess is the part you pay."));
    await openPanel();
    await page.getByRole("button", { name: "What’s an excess?" }).click();
    await expect.element(page.getByText(/the part you pay\./)).toBeVisible();
    expect(sent[0]!.page).toBeUndefined();
  });

  it("signed-in empty shows the 7.4 greeting and suggestions", async () => {
    await openPanel({ signedInName: "Jane", ownerId: "user-1" });
    await expect
      .element(
        page.getByText(
          "Hi Jane, I’m Kerbie, Kerb’s AI assistant. I can answer questions about your policies, documents and claims, and make some changes for you. I’ll always ask before changing anything.",
        ),
      )
      .toBeVisible();
    for (const q of [
      "When does my car policy renew?",
      "Where’s my certificate of insurance?",
      "How’s my claim going?",
      "Add a driver to my car policy",
    ]) {
      await expect.element(page.getByRole("button", { name: q })).toBeVisible();
    }
    await expect
      .element(page.getByRole("button", { name: "How do I make a claim?" }))
      .not.toBeInTheDocument();
  });

  it("a suggestion asks it, and the reply renders as limited Markdown", async () => {
    replies.push(reply("An excess is **the part you pay**. [Get a quote](/quote/car)"));
    await openPanel();
    await page.getByRole("button", { name: "What’s an excess?" }).click();
    await expect.element(page.getByText("the part you pay")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Get a quote" }))
      .toHaveAttribute("href", "/quote/car");
    expect(sent[0]!.messages).toEqual([
      expect.objectContaining({
        role: "user",
        parts: [{ type: "text", text: "What’s an excess?" }],
      }),
    ]);
  });

  it("while streaming, Stop replaces Send, and send is disabled while a reply is pending", async () => {
    replies.push(hanging);
    await openPanel();
    await ask("Hi");
    await expect.element(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Send" })).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect.element(page.getByRole("button", { name: "Send" })).toBeVisible();
  });

  it("a stopped reply stays on screen and isn't sent back", async () => {
    replies.push(hanging, reply("Second."));
    await openPanel();
    await ask("First");
    await expect.element(page.getByText("Half a")).toBeVisible();
    await page.getByRole("button", { name: "Stop" }).click();
    await ask("Second question");
    await expect.element(page.getByText("Second.")).toBeVisible();
    await expect.element(page.getByText("Half a")).toBeVisible();
    expect(sent[1]!.messages.map((m) => m.role)).toEqual(["user"]);
  });

  it("a signed reply is sent back with its signature", async () => {
    replies.push(reply("One."), reply("Two."));
    await openPanel();
    await ask("First");
    await expect.element(page.getByText("One.")).toBeVisible();
    await ask("Second");
    await expect.element(page.getByText("Two.")).toBeVisible();
    expect(sent[1]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(sent[1]!.messages[1]!.metadata).toMatchObject({ sig: "s".repeat(43) });
  });

  it("403 bot_check shows the bot check and resends with the token", async () => {
    replies.push(refusal(403, "bot_check"), reply("Passed."));
    await openPanel();
    await ask("Hi");
    await expect.element(page.getByText("Just checking you’re not a bot")).toBeVisible();
    await page.getByRole("button", { name: "Pass the check" }).click();
    await expect.element(page.getByText("Passed.")).toBeVisible();
    expect(sent.at(-1)!.turnstileToken).toBe("turnstile-token");
  });

  it("502 shows the error with Retry; Retry resends", async () => {
    replies.push(refusal(502, "failed"), reply("Back again."));
    await openPanel();
    await ask("Hi");
    await expect.element(page.getByRole("alert").getByText(/Something went wrong/)).toBeVisible();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect.element(page.getByText("Back again.")).toBeVisible();
  });

  it("offline disables the composer", async () => {
    await openPanel();
    window.dispatchEvent(new Event("offline"));
    await expect
      .element(page.getByText("You’re offline. Kerbie will be back when you reconnect."))
      .toBeVisible();
    await expect.element(page.getByRole("textbox", { name: /ask a question/i })).toBeDisabled();
    window.dispatchEvent(new Event("online"));
    await expect.element(page.getByRole("textbox", { name: /ask a question/i })).toBeEnabled();
  });

  it("status unavailable shows the unavailable state with no composer", async () => {
    available = false;
    await openPanel();
    await expect.element(page.getByText("Kerbie’s not available right now")).toBeVisible();
    await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
  });

  it("a 503 from the chat switches to the unavailable state", async () => {
    replies.push(refusal(503, "unavailable"));
    await openPanel();
    await ask("Hi");
    await expect.element(page.getByText("Kerbie’s not available right now")).toBeVisible();
    await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
  });

  it("429 slow_down says why, and offers a guest contact us", async () => {
    replies.push(refusal(429, "slow_down"));
    await openPanel();
    await ask("Hi");
    await expect
      .element(
        page.getByText(
          /To keep Kerbie safe from bots, there’s a limit of 10 messages every 10 minutes/,
        ),
      )
      .toBeVisible();
    await expect.element(page.getByRole("link", { name: "contact us" }).last()).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "your policy page" }))
      .not.toBeInTheDocument();
  });

  it("429 slow_down points a signed-in customer to their policy page", async () => {
    replies.push(refusal(429, "slow_down"));
    await openPanel({ signedInName: "Jane" });
    await ask("Hi");
    await expect.element(page.getByText(/if you’re changing your policy/)).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "your policy page" }))
      .toHaveAttribute("href", "/account/policies");
  });

  it("daily_limit shows the guest limit with Sign in, and the signed-in one without", async () => {
    replies.push(refusal(429, "daily_limit"));
    await openPanel();
    await ask("Hi");
    await expect.element(page.getByText(/today’s limit for guest questions/)).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Sign in" }))
      .toHaveAttribute("href", "/login");
  });

  it("daily_limit for a signed-in customer has no Sign in", async () => {
    replies.push(refusal(429, "daily_limit"));
    await openPanel({ signedInName: "Jane" });
    await ask("Hi");
    await expect.element(page.getByText(/today’s limit for Kerbie/)).toBeVisible();
    await expect.element(page.getByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
  });

  // Final review: a blip, an expired session and a failing check must not strand anyone
  it("reopening re-reads the status, so unavailable doesn't stick", async () => {
    available = false;
    await openPanel();
    await expect.element(page.getByText("Kerbie’s not available right now")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    available = true;
    await page.getByRole("button", { name: /ask kerbie/i }).click();
    await expect.element(page.getByRole("textbox", { name: /ask a question/i })).toBeVisible();
  });

  it("a 503 clears when the panel is reopened and Kerbie is back", async () => {
    replies.push(refusal(503, "unavailable"));
    await openPanel();
    await ask("Hi");
    await expect.element(page.getByText("Kerbie’s not available right now")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await page.getByRole("button", { name: /ask kerbie/i }).click();
    await expect.element(page.getByRole("textbox", { name: /ask a question/i })).toBeVisible();
  });

  it("a signed-in customer refused the bot check (session expired) sees the check too", async () => {
    replies.push(refusal(403, "bot_check"), reply("Passed."));
    await openPanel({ signedInName: "Jane" });
    await ask("Hi");
    await expect.element(page.getByText("Just checking you’re not a bot")).toBeVisible();
    await page.getByRole("button", { name: "Pass the check" }).click();
    await expect.element(page.getByText("Passed.")).toBeVisible();
  });

  it("a refused bot check retries by itself only once per question", async () => {
    widget.auto = true;
    replies.push(refusal(403, "bot_check"), refusal(403, "bot_check"), refusal(403, "bot_check"));
    await openPanel();
    await ask("Hi");
    await expect.element(page.getByText("Just checking you’re not a bot")).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(sent).toHaveLength(2);
  });

  it("a token isn't spent by a refusal that came before the bot check", async () => {
    replies.push(refusal(429, "slow_down"), reply("Fine."));
    await openPanel();
    await page.getByRole("button", { name: "Pass the check" }).click();
    await ask("First");
    await expect.element(page.getByText(/limit of 10 messages every 10 minutes/)).toBeVisible();
    await ask("Second");
    await expect.element(page.getByText("Fine.")).toBeVisible();
    expect(sent[1]!.turnstileToken).toBe("turnstile-token");
  });

  it("caps a question at 1,000 characters", async () => {
    await openPanel();
    await expect
      .element(page.getByRole("textbox", { name: /ask a question/i }))
      .toHaveAttribute("maxlength", "1000");
  });
});

describe("what the tools show under a reply (7.4)", () => {
  function replyWith(text: string, data: unknown[]): Reply {
    return {
      status: 200,
      body: sse([
        { type: "start" },
        { type: "start-step" },
        ...data.map((d, i) => ({ type: "data-kerbie", id: `c${i}`, data: d })),
        { type: "finish-step" },
        { type: "start-step" },
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: text },
        { type: "text-end", id: "t" },
        { type: "finish-step" },
        { type: "message-metadata", messageMetadata: { sig: "s".repeat(43), at: Date.now() } },
        { type: "finish", finishReason: "stop" },
      ]),
    };
  }

  const DOCUMENTS = {
    tool: "getMyDocuments",
    display: {
      kind: "documents",
      groups: [
        {
          title: "Volkswagen Golf",
          rows: [
            {
              title: "Certificate of motor insurance",
              meta: "PDF · updated 13 Dec 2026",
              href: "/api/policies/KRB-482913/documents/certificate",
              filename: "Kerb-KRB-482913-certificate.pdf",
            },
            {
              title: "Policy schedule",
              meta: "PDF · updated 13 Dec 2026",
              href: "/api/policies/KRB-482913/documents/schedule",
              filename: "Kerb-KRB-482913-schedule.pdf",
            },
          ],
        },
      ],
      chip: { label: "From your documents", href: "/account/documents", ref: null },
    },
  };

  const REVIEWS = {
    tool: "getReviewSummary",
    display: {
      kind: "reviews",
      average: 4.6,
      count: 48,
      quotes: [
        { stars: 5, text: "Sorted in a **week**.", shownAs: "Jane C.", product: "car" },
        { stars: 4, text: "Clear and calm.", shownAs: "Sam P.", product: "home" },
      ],
      link: { label: "Read all reviews", href: "/reviews", ref: null },
    },
  };

  it("document rows link the documents, with the chip", async () => {
    replies.push(replyWith("Here are your car policy documents:", [DOCUMENTS]));
    await openPanel({ signedInName: "Jane" });
    await ask("Where's my certificate?");
    const row = page.getByRole("link", { name: /Certificate of motor insurance/ });
    await expect
      .element(row)
      .toHaveAttribute("href", "/api/policies/KRB-482913/documents/certificate");
    await expect.element(row).toHaveAttribute("download", "Kerb-KRB-482913-certificate.pdf");
    await expect.element(page.getByText("PDF · updated 13 Dec 2026").first()).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: /From your documents/ }))
      .toHaveAttribute("href", "/account/documents");
  });

  it("review quotes are the customers' words, as plain text, with stars", async () => {
    replies.push(replyWith("Kerb has an average of **4.6 out of 5** from 48 reviews.", [REVIEWS]));
    await openPanel();
    await page.getByRole("button", { name: "What do customers say about Kerb?" }).click();
    await expect.element(page.getByText("Sorted in a **week**.")).toBeVisible();
    await expect.element(page.getByText("Jane C. · Car insurance")).toBeVisible();
    await expect.element(page.getByText("Sam P. · Home insurance")).toBeVisible();
    await expect.element(page.getByRole("img", { name: "5 out of 5 stars" })).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Read all reviews" }))
      .toHaveAttribute("href", "/reviews");
  });

  it("a chip waits for the reply to finish", async () => {
    replies.push({ ...hanging, before: [{ type: "data-kerbie", id: "c0", data: DOCUMENTS }] });
    await openPanel({ signedInName: "Jane" });
    await ask("Where's my certificate?");
    await expect.element(page.getByText("Half a")).toBeVisible();
    await expect.element(page.getByText(/From your/)).not.toBeInTheDocument();
  });

  it("a failed tool shows nothing", async () => {
    replies.push(
      replyWith("I couldn't load it just now.", [{ tool: "getMyClaims", display: null }]),
    );
    await openPanel({ signedInName: "Jane" });
    await ask("How's my claim?");
    await expect.element(page.getByText("I couldn't load it just now.")).toBeVisible();
    await expect.element(page.getByText(/From your/)).not.toBeInTheDocument();
  });
});
