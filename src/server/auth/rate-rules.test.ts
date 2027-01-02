import { describe, expect, it } from "vite-plus/test";

import { limitScale } from "#/server/db/rate-limit";

import { authRateLimit } from "./rate-rules";

describe("authRateLimit", () => {
  it("keeps the real limits outside previews", () => {
    const rules = authRateLimit(limitScale("production"));
    expect(rules.customRules["/sign-up/email"]).toEqual({ window: 900, max: 5 });
    expect(rules.customRules["/sign-in/email"]).toEqual({ window: 900, max: 10 });
    expect(rules.customRules["/request-password-reset"]).toEqual({ window: 900, max: 3 });
    expect(rules.max).toBe(100);
  });

  it("raises every limit on a preview, keeping the windows (8.1b)", () => {
    const rules = authRateLimit(limitScale("preview"));
    expect(rules.customRules["/sign-up/email"]).toEqual({ window: 900, max: 200 });
    expect(rules.customRules["/two-factor/verify-totp"]).toEqual({ window: 900, max: 400 });
    expect(rules.window).toBe(60);
    expect(rules.max).toBe(4000);
  });
});
