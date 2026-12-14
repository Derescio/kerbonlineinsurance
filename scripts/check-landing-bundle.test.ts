import { describe, expect, it } from "vite-plus/test";

import {
  LEAK_MARKERS,
  findLeaks,
  landingEntries,
  staticImports,
} from "./check-landing-bundle-core.ts";

// The landing page must not load Kerbie's chat code (7.2, decision 17): the AI SDK, the Markdown
// renderer and the panel live in a chunk only the launcher's dynamic import() reaches.

const MANIFEST = `var tsrStartManifest = () => ({ routes: { __root__: {
  preloads: ["/assets/index-AAA.js"],
  scripts: [{ attrs: { type: "module", src: "/assets/index-AAA.js" } }]
}, "/_site/": { preloads: ["/assets/landing-BBB.js"] } } });`;

describe("landingEntries", () => {
  it("reads the root's and the landing route's chunks from Start's manifest", () => {
    expect(landingEntries(MANIFEST).sort()).toEqual(["index-AAA.js", "landing-BBB.js"]);
  });
});

describe("staticImports", () => {
  it("follows static imports and skips dynamic import()", () => {
    const code = `import{a}from"./shared-1.js";import"./side-2.js";const P=()=>import("./Panel-3.js");`;
    expect(staticImports(code).sort()).toEqual(["shared-1.js", "side-2.js"]);
  });
});

describe("findLeaks", () => {
  const files: Record<string, string> = {
    "index-AAA.js": `import"./shared-1.js";const P=()=>import("./Panel-3.js");`,
    "landing-BBB.js": "landing",
    "shared-1.js": "shared",
    "Panel-3.js": `throw "Failed to fetch the chat response."; unwrapDisallowed`,
  };
  const read = (name: string) => files[name] ?? "";

  it("passes when chat code is only reachable through import()", () => {
    expect(findLeaks(["index-AAA.js", "landing-BBB.js"], read)).toEqual([]);
  });

  it("fails when a statically reached chunk holds a marker or is the panel", () => {
    files["shared-1.js"] = `x.unwrapDisallowed`;
    expect(findLeaks(["index-AAA.js"], read)).toEqual([
      { file: "shared-1.js", marker: "unwrapDisallowed" },
    ]);
    files["shared-1.js"] = `import"./Panel-3.js"`;
    expect(findLeaks(["index-AAA.js"], read).map((l) => l.file)).toContain("Panel-3.js");
  });

  it("checks the AI SDK, the Markdown renderer and the panel's own words", () => {
    expect(LEAK_MARKERS).toEqual(
      expect.arrayContaining([
        "Failed to fetch the chat response",
        "unwrapDisallowed",
        "Just checking you",
      ]),
    );
  });
});
