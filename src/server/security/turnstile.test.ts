import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { clientIp, createTurnstileVerifier, SITEVERIFY_URL } from "./turnstile";

const SECRET = "1x0000000000000000000000000000000AA";

function respond(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe("createTurnstileVerifier", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes when Cloudflare says success, posting the secret, token and IP", async () => {
    const fetch = respond({ success: true });
    const verify = createTurnstileVerifier({ secret: () => SECRET, fetch });
    expect(await verify("tok", "203.0.113.9")).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SITEVERIFY_URL);
    const sent = init.body as URLSearchParams;
    expect(sent.get("secret")).toBe(SECRET);
    expect(sent.get("response")).toBe("tok");
    expect(sent.get("remoteip")).toBe("203.0.113.9");
  });

  it("leaves the IP out when there isn't one", async () => {
    const fetch = respond({ success: true });
    await createTurnstileVerifier({ secret: () => SECRET, fetch })("tok", null);
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.body as URLSearchParams).has("remoteip")).toBe(false);
  });

  it("fails when Cloudflare says no", async () => {
    const verify = createTurnstileVerifier({
      secret: () => SECRET,
      fetch: respond({ success: false }),
    });
    expect(await verify("tok", null)).toBe(false);
  });

  it("fails on an error response", async () => {
    const verify = createTurnstileVerifier({
      secret: () => SECRET,
      fetch: respond({ success: true }, 500),
    });
    expect(await verify("tok", null)).toBe(false);
  });

  it("fails when the request fails", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("network");
    });
    expect(await createTurnstileVerifier({ secret: () => SECRET, fetch })("tok", null)).toBe(false);
  });

  it("fails after 5 seconds without an answer", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    );
    const result = createTurnstileVerifier({ secret: () => SECRET, fetch })("tok", null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe(false);
  });
});

describe("clientIp", () => {
  it("takes the first forwarded address", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe(
      "203.0.113.9",
    );
  });

  it("is null without one", () => {
    expect(clientIp(new Headers())).toBeNull();
  });
});
