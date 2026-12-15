import routeTree from "#/routeTree.gen.ts?raw";

// The page a question came from (7.3, decision 3): the panel sends the deepest matched route id,
// and only ids that exist in the app are kept, so no URL, id or query string reaches ai_usage.
// Read from the generated route tree's source at build time (a string, not the route modules).

const MAX_LENGTH = 200;

function routeIds(source: string): ReadonlySet<string> {
  const block = /export interface FileRoutesById \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? "";
  const ids = [...block.matchAll(/^\s*'([^']+)':/gm)].map((match) => match[1] ?? "");
  return new Set(ids.filter((id) => id.startsWith("/")));
}

const ROUTE_IDS = routeIds(routeTree);

export function pageIdOf(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_LENGTH) return null;
  return ROUTE_IDS.has(raw) ? raw : null;
}
