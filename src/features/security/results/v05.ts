import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V5 File Handling (reviewed 23 Dec 2026). See results/index.ts.
export const v05: RequirementResult[] = [
  {
    id: "V5.1.1",
    result: "pass",
    note: "Each upload kind's types, size and count are documented and held in one file: photos (WebP, JPEG, 4 MB), claim PDFs (10 MB), review photos, and staff imports (.xlsx or CSV, 10 MB).",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "## 6. File storage (Cloudflare R2)" },
      {
        kind: "code",
        path: "src/server/uploads/limits.ts",
        contains: "export const ORIGINAL_MAX_BYTES = 10 * MB",
      },
    ],
  },
  {
    id: "V5.2.1",
    result: "pass",
    note: "Sizes are checked before an upload link is issued, and the signed link fixes the exact length, so storage refuses a bigger file.",
    evidence: [
      {
        kind: "test",
        path: "src/server/uploads/uploads.test.ts",
        contains: "refuses a photo over 4 MB, an empty file and a non-integer size",
      },
      {
        kind: "test",
        path: "src/server/uploads/store.test.ts",
        contains: "signs a 5-minute PUT with the type and length",
      },
    ],
  },
  {
    id: "V5.2.2",
    result: "pass",
    note: "The type is checked twice: the declared type against the kind's allowlist, then the file's first bytes after upload. A mismatch is rejected and never served.",
    evidence: [
      {
        kind: "test",
        path: "src/server/uploads/uploads.test.ts",
        contains: "refuses the wrong type for the kind",
      },
      {
        kind: "test",
        path: "src/server/data/files.int.test.ts",
        contains: "makes a real WebP, JPEG or PDF ready",
      },
    ],
  },
  {
    id: "V5.2.3",
    result: "fail",
    note: "A staff import (.xlsx) is a zip, opened by exceljs without a cap on its uncompressed size or entry count. Only staff with the data.upload permission can upload one, and the file itself is capped at 10 MB.",
    evidence: [{ kind: "code", path: "src/server/imports/parse.ts", contains: "exceljs" }],
    finding: "F-007",
  },
  {
    id: "V5.3.1",
    result: "pass",
    note: "Uploads go to a private R2 bucket, never the app's public folder, and are only ever served as files through signed links. Nothing uploaded can run as code.",
    evidence: [
      { kind: "test", path: "src/server/uploads/store.test.ts", contains: "signs a 5-minute GET" },
    ],
  },
  {
    id: "V5.3.2",
    result: "pass",
    note: "Storage keys are built from the kind, the user id and a random file id; the uploaded file's own name is never used.",
    evidence: [
      {
        kind: "code",
        path: "src/server/uploads/keys.ts",
        contains:
          "export function objectKey(kind: FileKind, userId: string, fileId: string, mime: FileMime)",
      },
      { kind: "test", path: "src/server/uploads/uploads.test.ts", contains: "puts the kind first" },
    ],
  },
  {
    id: "V5.4.1",
    result: "fail",
    note: "Uploaded file names are ignored, and policy documents are served with a Content-Disposition filename, but claim photos and PDFs open from R2 without one.",
    evidence: [
      {
        kind: "test",
        path: "src/server/documents/response.int.test.ts",
        contains: "Content-Disposition",
      },
      {
        kind: "code",
        path: "src/server/uploads/store.ts",
        contains: "presignGet(key: string): Promise<string>",
      },
    ],
    finding: "F-009",
  },
  {
    id: "V5.4.2",
    result: "pass",
    note: "Every filename Kerb serves is built from a reference it issued and a fixed kind (KRB-482913-certificate.pdf), never from user text.",
    evidence: [
      {
        kind: "code",
        path: "src/server/kerbie/tools/dto.ts",
        contains: "documentFilename(policy.reference, kind)",
      },
    ],
  },
  {
    id: "V5.4.3",
    result: "fail",
    note: "Uploads aren't scanned by an antivirus. They're limited to photos and PDFs, checked by their first bytes, kept private, and opened only by their owner and claims staff.",
    evidence: [
      { kind: "code", path: "src/server/uploads/magic.ts", contains: "export function detectType" },
    ],
    finding: "F-008",
  },
];
