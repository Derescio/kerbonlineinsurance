// Which URL e2e.yml tests (8.1b). Vercel's deploy event carries the deployment's own URL, but a
// preview builds its links (Stripe's return, emails, Google) from its branch alias
// (src/server/auth/origins.ts), so a run started on the deployment URL lands signed out after
// paying. This asks Vercel's API for the deployment's aliases and picks the one the app uses:
// staging's own alias, else the branch alias. Without VERCEL_TOKEN it keeps the URL it was given.
// Usage: node scripts/e2e-test-url.ts <deployment url>   (prints the URL to test)

const PROJECT = "kerbonlineinsurance";
const SUFFIX = ".vercel.app";
const STAGING = `${PROJECT}-staging${SUFFIX}`;

/** The URL to test: staging's alias, else a `-git-` branch alias, else the URL given */
export function pickTestUrl(deploymentUrl: string, aliases: string[]): string {
  const ours = aliases
    .map((alias) => alias.toLowerCase())
    .filter((alias) => alias.startsWith(`${PROJECT}-`) && alias.endsWith(SUFFIX));
  const pick =
    ours.find((alias) => alias === STAGING) ??
    ours.find((alias) => alias.startsWith(`${PROJECT}-git-`));
  return pick ? `https://${pick}` : deploymentUrl;
}

async function aliasesOf(deploymentUrl: string, token: string, team: string): Promise<string[]> {
  const host = new URL(deploymentUrl).host;
  const response = await fetch(
    `https://api.vercel.com/v13/deployments/${encodeURIComponent(host)}?slug=${encodeURIComponent(team)}`,
    { headers: { authorization: `Bearer ${token}` }, redirect: "error" },
  );
  if (!response.ok) throw new Error(`Vercel API answered ${response.status}`);
  const body = (await response.json()) as { alias?: unknown };
  return Array.isArray(body.alias)
    ? body.alias.filter((a): a is string => typeof a === "string")
    : [];
}

async function main(url: string) {
  if (!URL.canParse(url)) {
    console.error(`::error::Not a URL: ${url}`);
    process.exit(1);
  }
  const token = process.env.VERCEL_TOKEN?.trim();
  const team = process.env.VERCEL_TEAM_SLUG?.trim() || "damion-wilsons-projects";
  if (!token) {
    console.error("::warning::VERCEL_TOKEN isn't set, so the deployment URL is tested as given");
    console.log(url);
    return;
  }
  console.log(pickTestUrl(url, await aliasesOf(url, token, team)));
}

if (process.argv[1]?.endsWith("e2e-test-url.ts")) {
  await main(process.argv[2] ?? "");
}
