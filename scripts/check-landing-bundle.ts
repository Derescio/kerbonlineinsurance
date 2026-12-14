import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { findLeaks, landingEntries } from "./check-landing-bundle-core.ts";

// Run after `vp build` (7.2, decision 17): fails if the landing page's chunks hold Kerbie's chat code.
//   vp build && vp run kerbie:bundle-check

const SERVER = ".output/server";
const ASSETS = ".output/public/assets";

const manifestFile = existsSync(SERVER)
  ? readdirSync(SERVER).find((name) => name.startsWith("_tanstack-start-manifest"))
  : undefined;
if (!manifestFile || !existsSync(ASSETS)) {
  console.error("No build found: run `vp build` first.");
  process.exit(1);
}

const entries = landingEntries(readFileSync(join(SERVER, manifestFile), "utf8"));
if (entries.length === 0) {
  console.error("The build manifest names no landing chunks: has its format changed?");
  process.exit(1);
}

const read = (file: string) => {
  const path = join(ASSETS, file);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};
const leaks = findLeaks(entries, read);
const panel = readdirSync(ASSETS).find((name) => name.startsWith("Panel-"));

if (!panel) {
  console.error("No Panel-*.js chunk: the panel is no longer loaded lazily.");
  process.exit(1);
}
if (leaks.length > 0) {
  for (const { file, marker } of leaks)
    console.error(`Landing bundle holds Kerbie code: ${file} (${marker})`);
  process.exit(1);
}
console.log(
  `Landing bundle is free of Kerbie's chat code (checked ${entries.join(", ")}; panel in ${panel}).`,
);
