import { createHash } from "node:crypto";

import raw from "./knowledge.md?raw";

// The knowledge file (7.2, decision 5): the only facts Kerbie may use. Its source notes are HTML
// comments for reviewers, removed here so the model never sees them.

export const KNOWLEDGE = raw
  .replace(/<!--[\s\S]*?-->/g, "")
  .replace(/\n{3,}/g, "\n\n")
  .trim();

/** Recorded with every eval run, so a change to the file always shows in the results */
export const KNOWLEDGE_SHA256 = createHash("sha256").update(KNOWLEDGE).digest("hex");
