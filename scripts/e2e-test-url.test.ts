import { describe, expect, it } from "vite-plus/test";

import { pickTestUrl } from "./e2e-test-url";

// 8.1b: a preview's links (Stripe's return, emails, Google) go to its branch alias, so E2E started on
// the deployment's own URL landed signed out on /login after paying (1 Jan 2027)

const DEPLOYMENT = "https://kerbonlineinsurance-etn18t7f6-damion-wilsons-projects.vercel.app";
const BRANCH = "kerbonlineinsurance-git-slice-81-217e6f-damion-wilsons-projects.vercel.app";

describe("pickTestUrl", () => {
  it("picks a preview's branch alias over its deployment URL", () => {
    expect(pickTestUrl(DEPLOYMENT, ["kerbonlineinsurance-xyz.vercel.app", BRANCH])).toBe(
      `https://${BRANCH}`,
    );
  });

  it("picks staging's own alias for a staging deploy", () => {
    const aliases = [
      "kerbonlineinsurance-git-staging-damion-wilsons-projects.vercel.app",
      "kerbonlineinsurance-staging.vercel.app",
    ];
    expect(pickTestUrl(DEPLOYMENT, aliases)).toBe("https://kerbonlineinsurance-staging.vercel.app");
  });

  it("keeps the deployment URL when there's no alias to prefer", () => {
    expect(pickTestUrl(DEPLOYMENT, [])).toBe(DEPLOYMENT);
  });

  it("leaves a URL that's already an alias as it is", () => {
    expect(pickTestUrl(`https://${BRANCH}`, [])).toBe(`https://${BRANCH}`);
  });

  it("ignores aliases outside the project's vercel.app hosts", () => {
    expect(pickTestUrl(DEPLOYMENT, ["kerbonlineinsurance-git-x.evil.test"])).toBe(DEPLOYMENT);
  });
});
