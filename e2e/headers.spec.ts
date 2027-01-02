import { contentSecurityPolicy, staticSecurityHeaders } from "../src/server/security-headers";
import { expect, test, type APIResponse } from "./fixtures";

// The security headers as a deploy actually serves them (8.1a), on the HTML, an API route and a
// static file. Read-only (GET only, no sign-up), so it's the one spec allowed against production:
// e2e.yml runs production with `--grep @readonly`. engineering.md section 9 has the policy.

const PATHS = ["/", "/api/kerbie/status", "/favicon.ico"];

// `vp preview` doesn't apply Vercel's route rules, so locally only the CSP (set in request
// middleware) is there; a deploy serves the static set on every response.
const deployed = (baseURL: string | undefined) =>
  !!baseURL && !/^https?:\/\/(localhost|127\.0\.0\.1)/.test(baseURL);

const csp = (response: APIResponse) => response.headers()["content-security-policy"] ?? "";

const directives = (policy: string) =>
  new Map(
    policy
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter((words) => words[0])
      .map(([name, ...values]) => [name, values]),
  );

test.describe("security headers @readonly", () => {
  for (const path of PATHS) {
    test(`${path} carries the static security headers`, async ({ request, baseURL }) => {
      test.skip(!deployed(baseURL), "the static set comes from Vercel route rules");
      const response = await request.get(path);
      expect(response.status()).toBe(200);
      const headers = response.headers();
      for (const [name, value] of Object.entries(staticSecurityHeaders)) {
        expect(headers[name.toLowerCase()], name).toBe(value);
      }
      expect(headers["x-powered-by"]).toBeUndefined();
      expect(headers["server"] ?? "").not.toMatch(/\d/);
    });
  }

  test("the HTML's CSP is strict and nonce-based", async ({ request }) => {
    const policy = directives(csp(await request.get("/")));
    expect(policy.get("default-src")).toEqual(["'self'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'self'"]);
    expect(policy.get("form-action")).toEqual(["'self'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(policy.get("script-src")?.some((value) => value.startsWith("'nonce-"))).toBe(true);
    for (const [name, values] of policy) {
      expect(values, name).not.toContain("'unsafe-eval'");
      if (name !== "style-src-attr") expect(values, name).not.toContain("'unsafe-inline'");
    }
  });

  test("the CSP served matches the one in the code", async ({ request }) => {
    const served = csp(await request.get("/"));
    const nonce = /'nonce-([^']+)'/.exec(served)?.[1] ?? "";
    const names = [...directives(served).keys()];
    expect(names).toEqual([...directives(contentSecurityPolicy(nonce)).keys()]);
  });

  test("each uncached page load gets a fresh nonce", async ({ request }) => {
    const first = await request.get("/");
    const second = await request.get("/");
    // A CDN-cached page shares one nonce for the cache window (3.4), allowed on pages with no
    // user content only
    const cached = [first, second].some((r) => r.headers()["x-vercel-cache"] === "HIT");
    test.skip(cached, "served from the CDN cache");
    const nonce = (response: APIResponse) => /'nonce-([^']+)'/.exec(csp(response))?.[1];
    expect(nonce(first)).toBeTruthy();
    expect(nonce(first)).not.toBe(nonce(second));
  });
});
