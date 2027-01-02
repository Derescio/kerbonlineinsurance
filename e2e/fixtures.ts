import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";

export * from "@playwright/test";

// Every E2E test fails on a Content-Security-Policy violation (8.1a), not just the smoke test.
// Specs import `test` and `expect` from here instead of @playwright/test.
//
// The page reports a violation as a `securitypolicyviolation` event; an init script forwards it to
// the console, where the context's listener collects it. Contexts a test opens itself with
// browser.newContext() are watched too.

const PREFIX = "CSP violation:";

async function watch(context: BrowserContext, violations: string[]) {
  await context.addInitScript((prefix) => {
    document.addEventListener("securitypolicyviolation", (event) => {
      console.error(`${prefix} ${event.violatedDirective} ${event.blockedURI}`);
    });
  }, PREFIX);
  const listen = (page: Page) =>
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().startsWith(PREFIX)) {
        violations.push(`${page.url()}: ${message.text()}`);
      }
    });
  context.pages().forEach(listen);
  context.on("page", listen);
}

export const test = base.extend<{ cspViolations: string[] }>({
  cspViolations: [
    async ({ context, browser }, use) => {
      const violations: string[] = [];
      await watch(context, violations);

      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (...args) => {
        const opened = await newContext(...args);
        await watch(opened, violations);
        return opened;
      };

      await use(violations);

      browser.newContext = newContext;
      expect(violations, "CSP violations").toEqual([]);
    },
    { auto: true },
  ],
});
