import { randomBytes } from "node:crypto";

import { hashPipelineKey } from "../src/server/imports/pipeline-auth.ts";

// A new pipeline key for the 6.13 import endpoint (decision 1):
//   pnpm pipeline-key
// The hash goes into IMPORTS_PIPELINE_KEY_HASHES (Vercel, .env.local); the plain key goes to the
// caller only: Key Vault from 9.2, or E2E_PIPELINE_KEY for the E2E. Neither is written anywhere.
const key = randomBytes(32).toString("base64url");
console.log(`key:  ${key}`);
console.log(`hash: ${hashPipelineKey(key)}`);
