import { describe, expect, it } from "vite-plus/test";

import { Route as CarRoute } from "./quote.car";
import { Route as HomeRoute } from "./quote.home";

// The car and home journeys carry the signed-in customer's details in their loader data (6.1c,
// decision 13), so the page itself is never stored, as My quotes and the pay page aren't
describe("the journey routes' headers", () => {
  it.each([
    ["car", CarRoute],
    ["home", HomeRoute],
  ])("/quote/%s is private and never stored", (_product, route) => {
    const headers = (route.options as { headers?: () => Record<string, string> }).headers?.();
    expect(headers).toEqual({ "Cache-Control": "private, no-store" });
  });
});
