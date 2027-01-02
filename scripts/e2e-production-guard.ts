// The production guard for e2e.yml (8.1a). The full E2E suite signs up, buys and claims, so it may
// only run against a deploy behind Vercel's login (previews and staging). Production answers
// anyone, so it gets the read-only specs alone (`--grep @readonly`). Two checks, either refuses:
//   - the URL's host is the production alias, however it's written (case, port, trailing dot)
//   - the deploy answers an anonymous request without sending it to Vercel's login, which catches
//     a production deployment's own URL too
// Usage (no bypass header is sent, on purpose):
//   node scripts/e2e-production-guard.ts <url> <grep>

const PRODUCTION_HOST = "kerbonlineinsurance.vercel.app";
const READ_ONLY = "@readonly";

export interface AnonymousAnswer {
  status: number;
  location: string | null;
}

function isBehindLogin({ status, location }: AnonymousAnswer): boolean {
  if (status === 401 || status === 403) return true;
  return status >= 300 && status < 400 && !!location?.startsWith("https://vercel.com/sso-api");
}

/** The reason to refuse the run, or null when it may go ahead */
export function productionRefusal(input: {
  url: string;
  grep: string;
  anonymous: AnonymousAnswer;
}): string | null {
  if (!URL.canParse(input.url)) return `Not a URL: ${input.url}`;
  const host = new URL(input.url).hostname.toLowerCase().replace(/\.$/, "");
  const production = host === PRODUCTION_HOST || !isBehindLogin(input.anonymous);
  if (production && input.grep !== READ_ONLY) {
    return `Production runs are read-only: set grep to ${READ_ONLY} (${host} answers without a login)`;
  }
  return null;
}

async function main(url: string, grep: string) {
  let anonymous: AnonymousAnswer = { status: 0, location: null };
  if (URL.canParse(url)) {
    const response = await fetch(url, { redirect: "manual" });
    anonymous = { status: response.status, location: response.headers.get("location") };
  }
  const refusal = productionRefusal({ url, grep, anonymous });
  if (refusal) {
    console.error(`::error::${refusal}`);
    process.exit(1);
  }
  console.log(`OK: ${url} answers anonymous requests with ${anonymous.status}`);
}

if (process.argv[1]?.endsWith("e2e-production-guard.ts")) {
  // `vp run e2e:guard -- <url> <grep>` passes the "--" on
  const args = process.argv.slice(2).filter((arg, i) => !(i === 0 && arg === "--"));
  await main(args[0] ?? "", args[1] ?? "");
}
