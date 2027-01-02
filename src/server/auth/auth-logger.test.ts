import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { authLogger } from "./auth-logger";

// F-035 (8.1b): Better Auth logs a failed query with its parameters, so a session lookup the
// database refuses put the session token in the function logs (rotation dry run, 1 Jan 2027)

// Made up: the shape of a session token, never a real one
const TOKEN = "fake-session-token-for-f035";

function drizzleError(): Error {
  const cause = Object.assign(new Error(`password authentication failed ${TOKEN}`), {
    code: "28P01",
  });
  return Object.assign(new Error(`Failed query: select … from "sessions" params: ${TOKEN}`), {
    name: "DrizzleQueryError",
    params: [TOKEN],
    cause,
  });
}

const printed = (spy: ReturnType<typeof vi.spyOn>) => JSON.stringify(spy.mock.calls);

describe("authLogger (F-035)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("prints the message and an error's name and SQLSTATE, never its params or cause", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    authLogger.log!("error", "INTERNAL_SERVER_ERROR", drizzleError());
    const out = printed(error);
    expect(out).toContain("INTERNAL_SERVER_ERROR");
    expect(out).toContain("DrizzleQueryError");
    expect(out).toContain("28P01");
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain("Failed query");
  });

  it("drops arguments that aren't errors", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    authLogger.log!("warn", "Rate limiting could not determine a client IP", { ip: "1.2.3.4" });
    const out = printed(warn);
    expect(out).toContain("Rate limiting could not determine a client IP");
    expect(out).not.toContain("1.2.3.4");
  });

  it("sends each level to the matching console method", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    authLogger.log!("error", "e");
    authLogger.log!("warn", "w");
    authLogger.log!("info", "i");
    authLogger.log!("debug", "d");
    expect(error).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledTimes(2);
  });
});
