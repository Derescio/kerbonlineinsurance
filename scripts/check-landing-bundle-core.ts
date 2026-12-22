// What `vp run kerbie:bundle-check` checks (7.2, decision 17), pure so it's tested on fixtures.
// From TanStack Start's built manifest it takes the chunks the landing page loads (the root's and
// the `/_site/` route's), follows their static imports, and fails if any of them holds Kerbie's chat
// code. Dynamic import() isn't followed: that's how the launcher loads the panel on first open.
// (Turnstile isn't a marker: sign-up and password reset already load it on every page's bundle.)

export const LEAK_MARKERS = [
  // The AI SDK's chat transport
  "Failed to fetch the chat response",
  // react-markdown's options, as the reply renderer passes them
  "unwrapDisallowed",
  // The panel's own words
  "Just checking you",
] as const;

export interface Leak {
  file: string;
  marker: string;
}

/** Chunk file names the root and the landing route preload or run */
export function landingEntries(manifestSource: string): string[] {
  const names = new Set<string>();
  for (const route of ["__root__", '"/_site/"', '"/_site"']) {
    const start = manifestSource.indexOf(`${route}:`);
    if (start === -1) continue;
    const end = manifestSource.indexOf("}", manifestSource.indexOf("preloads", start));
    const block = manifestSource.slice(start, end === -1 ? undefined : end);
    for (const match of block.matchAll(/\/assets\/([\w.-]+\.js)/g)) names.add(match[1]!);
  }
  return [...names];
}

/** Sibling chunks a chunk imports statically: `from"./x.js"` and `import"./x.js"`, not import() */
export function staticImports(code: string): string[] {
  const found = new Set<string>();
  for (const match of code.matchAll(/(?:\bfrom\s*|\bimport\s*)(["'])\.\/([\w.-]+\.js)\1/g)) {
    found.add(match[2]!);
  }
  return [...found];
}

export function findLeaks(entries: string[], read: (file: string) => string): Leak[] {
  const seen = new Set<string>();
  const queue = [...entries];
  const leaks: Leak[] = [];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = read(file);
    if (file.startsWith("Panel-")) leaks.push({ file, marker: "the panel chunk" });
    for (const marker of LEAK_MARKERS) if (code.includes(marker)) leaks.push({ file, marker });
    queue.push(...staticImports(code));
  }
  return leaks;
}
