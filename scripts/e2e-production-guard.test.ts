import { describe, expect, it } from "vite-plus/test";

import { productionRefusal } from "./e2e-production-guard";

// e2e.yml's first step (8.1a): the full E2E suite signs up, buys and claims, so it must never run
// against production. Previews and staging sit behind Vercel's login; production answers anyone.

const protectedDeploy = {
  status: 302,
  location: "https://vercel.com/sso-api?url=https%3A%2F%2Fkerbonlineinsurance-staging.vercel.app",
};
const publicDeploy = { status: 200, location: null };

describe("productionRefusal", () => {
  it("lets the full suite run against a deploy behind Vercel's login", () => {
    const url = "https://kerbonlineinsurance-staging.vercel.app";
    expect(productionRefusal({ url, grep: "", anonymous: protectedDeploy })).toBeNull();
    expect(
      productionRefusal({ url, grep: "", anonymous: { status: 401, location: null } }),
    ).toBeNull();
  });

  it("refuses the full suite against any deploy that answers without a login", () => {
    const url = "https://kerbonlineinsurance-abc123-damion-wilsons-projects.vercel.app";
    expect(productionRefusal({ url, grep: "", anonymous: publicDeploy })).toMatch(/read-only/);
    expect(productionRefusal({ url, grep: "@smoke", anonymous: publicDeploy })).toMatch(
      /read-only/,
    );
  });

  it("refuses the production host however it's written, even if the check couldn't reach it", () => {
    for (const url of [
      "https://kerbonlineinsurance.vercel.app",
      "https://KerbOnlineInsurance.vercel.app/",
      "https://kerbonlineinsurance.vercel.app:443/?x=1",
      "https://kerbonlineinsurance.vercel.app./",
      "https://someone@kerbonlineinsurance.vercel.app",
      "http://kerbonlineinsurance.vercel.app",
    ]) {
      expect(productionRefusal({ url, grep: "", anonymous: protectedDeploy }), url).toMatch(
        /read-only/,
      );
    }
  });

  it("refuses a URL it can't parse", () => {
    expect(productionRefusal({ url: "not a url", grep: "", anonymous: protectedDeploy })).toMatch(
      /URL/,
    );
  });

  it("allows production with exactly @readonly", () => {
    const url = "https://kerbonlineinsurance.vercel.app";
    expect(productionRefusal({ url, grep: "@readonly", anonymous: publicDeploy })).toBeNull();
    expect(productionRefusal({ url, grep: "@readonly|@smoke", anonymous: publicDeploy })).toMatch(
      /read-only/,
    );
  });
});
