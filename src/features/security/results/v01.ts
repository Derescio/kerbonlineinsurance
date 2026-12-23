import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V1 Encoding and Sanitization (reviewed 23 Dec 2026). See results/index.ts.
export const v01: RequirementResult[] = [
  {
    id: "V1.1.1",
    result: "pass",
    note: "Input arrives as JSON or form fields, is decoded once by the platform, and is then validated with zod at the server. Nothing decodes it again after validation.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "parseInput(input, raw?.input)",
      },
    ],
  },
  {
    id: "V1.1.2",
    result: "pass",
    note: "Escaping happens at the last step: React escapes everything it renders, emails escape each value as the HTML is built, and the database driver parameterises every query.",
    evidence: [
      { kind: "code", path: "src/server/email/templates.ts", contains: "const escapeHtml" },
      {
        kind: "test",
        path: "src/features/kerbie/reply.test.ts",
        contains: "strips raw HTML and <script>",
      },
    ],
  },
  {
    id: "V1.2.1",
    result: "pass",
    note: "Pages render through React, which encodes text and attributes for their context. Reviews and claim notes are rendered as plain text, and the one raw HTML insertion is the 2FA QR code, an SVG generated on the page with no user text in it.",
    evidence: [
      {
        kind: "code",
        path: "src/features/auth/two-factor/SetupSteps.tsx",
        contains: "no user text goes in unescaped",
      },
      { kind: "code", path: "src/server/email/templates.ts", contains: "escapeHtml(link.url)" },
    ],
  },
  {
    id: "V1.2.2",
    result: "pass",
    note: "Links Kerbie writes are allowed only to Kerb's own paths and the contact address; javascript:, data: and other sites become plain text. Notification links are limited to in-app paths by a database check.",
    evidence: [
      {
        kind: "test",
        path: "src/features/kerbie/reply.test.ts",
        contains: "drops other sites, protocol-relative, javascript: and data: links",
      },
      {
        kind: "code",
        path: "src/server/db/schema/notifications.ts",
        contains: "notifications_link_path_check",
      },
    ],
  },
  {
    id: "V1.2.3",
    result: "pass",
    note: "Kerb never writes script text itself. Server data reaches the page through TanStack Start's serialiser, the CSP allows only nonce'd scripts, and no 'unsafe-eval' or 'unsafe-inline' script source is allowed.",
    evidence: [
      {
        kind: "test",
        path: "e2e/headers.spec.ts",
        contains: "the HTML's CSP is strict and nonce-based",
      },
    ],
  },
  {
    id: "V1.2.4",
    result: "pass",
    note: "Every query goes through Drizzle ORM with bound parameters. Raw SQL appears only in schema check constraints built from constants in the code, never from input.",
    evidence: [
      { kind: "code", path: "src/server/db/schema/columns.ts", contains: "sql.raw(values.map" },
      { kind: "code", path: "src/server/db/client.ts", contains: "drizzle" },
    ],
  },
  {
    id: "V1.2.5",
    result: "not-applicable",
    note: "Kerb runs no operating-system commands: the app code has no child_process or shell calls.",
    evidence: [],
  },
  { id: "V1.2.6", result: "not-applicable", note: "Kerb has no LDAP directory.", evidence: [] },
  { id: "V1.2.7", result: "not-applicable", note: "Kerb runs no XPath queries.", evidence: [] },
  { id: "V1.2.8", result: "not-applicable", note: "Kerb has no LaTeX processor.", evidence: [] },
  {
    id: "V1.2.9",
    result: "not-applicable",
    note: "No regular expression is ever built from user input: every pattern is a constant in the code.",
    evidence: [],
  },
  {
    id: "V1.3.1",
    result: "not-applicable",
    note: "Kerb has no rich-text or WYSIWYG editor. Reviews, claim details and messages are plain text.",
    evidence: [],
  },
  {
    id: "V1.3.2",
    result: "pass",
    note: "There's no eval or dynamic code in the app. zod's JIT is switched off so it never probes new Function, and the CSP forbids 'unsafe-eval'.",
    evidence: [
      { kind: "code", path: "src/lib/zod-jitless.ts", contains: "new Function" },
      { kind: "test", path: "e2e/headers.spec.ts", contains: "'unsafe-eval'" },
    ],
  },
  {
    id: "V1.3.3",
    result: "pass",
    note: "The places user text reaches another interpreter are emails (escaped HTML through Resend's JSON API) and Kerbie's replies (limited Markdown, raw HTML stripped). Every field has a maximum length in its schema.",
    evidence: [
      { kind: "code", path: "src/server/email/templates.ts", contains: "const escapeHtml" },
      {
        kind: "test",
        path: "src/features/kerbie/reply.test.ts",
        contains: "renders images, headings, tables and code as text",
      },
    ],
  },
  {
    id: "V1.3.4",
    result: "pass",
    note: "Uploads accept only WebP and JPEG photos and PDFs, checked by declared type and by the file's first bytes. SVG is never accepted.",
    evidence: [
      {
        kind: "code",
        path: "src/server/uploads/limits.ts",
        contains: 'const imageMimes: readonly FileMime[] = ["image/webp", "image/jpeg"]',
      },
      {
        kind: "test",
        path: "src/server/uploads/uploads.test.ts",
        contains: "refuses the wrong type for the kind",
      },
    ],
  },
  {
    id: "V1.3.5",
    result: "pass",
    note: "Kerbie's replies are the only Markdown: raw HTML is skipped, only a small set of elements is allowed, and links outside Kerb become text.",
    evidence: [
      { kind: "code", path: "src/features/kerbie/Reply.tsx", contains: "skipHtml" },
      {
        kind: "test",
        path: "src/features/kerbie/reply.test.ts",
        contains:
          "turns https://evil.example, //evil.example, javascript: and data: links into text",
      },
    ],
  },
  {
    id: "V1.3.6",
    result: "pass",
    note: "The server calls only fixed services (Cloudflare Turnstile, Stripe, Anthropic, Resend, R2) at addresses in the code. No user input chooses a host, path or port.",
    evidence: [
      { kind: "code", path: "src/server/security/turnstile.ts", contains: "SITEVERIFY_URL" },
    ],
  },
  {
    id: "V1.3.7",
    result: "pass",
    note: "Email templates are fixed code with escaped values slotted in; no template is ever built from input. Kerbie's system prompt is fixed text the browser can't change.",
    evidence: [
      {
        kind: "code",
        path: "src/server/email/templates.ts",
        contains: 'subject: "Confirm your email for Kerb"',
      },
      {
        kind: "test",
        path: "src/server/kerbie/request.test.ts",
        contains: "a system role is refused",
      },
    ],
  },
  {
    id: "V1.3.8",
    result: "not-applicable",
    note: "Kerb isn't Java and has no JNDI.",
    evidence: [],
  },
  { id: "V1.3.9", result: "not-applicable", note: "Kerb has no memcache.", evidence: [] },
  {
    id: "V1.3.10",
    result: "not-applicable",
    note: "No format-string functions are used on input; TypeScript template literals don't interpret their values.",
    evidence: [],
  },
  {
    id: "V1.3.11",
    result: "pass",
    note: "Mail goes through Resend's JSON API, not SMTP, so input can't add headers. Subjects are fixed text, and names in the body are HTML-escaped.",
    evidence: [
      { kind: "code", path: "src/server/email/templates.ts", contains: "${escapeHtml(hello)}" },
    ],
  },
  {
    id: "V1.4.1",
    result: "not-applicable",
    note: "Kerb is TypeScript on Node.js, a memory-safe runtime, with no native code of its own.",
    evidence: [],
  },
  {
    id: "V1.4.2",
    result: "pass",
    note: "Money is held as integer pence (and micro-dollars for AI spend) with ranges checked in each schema, so sums stay well inside safe integers.",
    evidence: [{ kind: "code", path: "src/features/claims/schema.ts", contains: ".max(" }],
  },
  {
    id: "V1.4.3",
    result: "not-applicable",
    note: "Memory is managed by the JavaScript runtime; Kerb allocates none by hand.",
    evidence: [],
  },
  {
    id: "V1.5.1",
    result: "pass",
    note: "The only XML Kerb parses is inside .xlsx files staff upload, read with exceljs, whose parser doesn't resolve external entities. The upload is checked by its first bytes before it's read.",
    evidence: [
      { kind: "code", path: "src/server/imports/parse.ts", contains: "exceljs" },
      {
        kind: "test",
        path: "src/server/imports/job.int.test.ts",
        contains: "rejects a workbook it can't read with a plain message",
      },
    ],
  },
  {
    id: "V1.5.2",
    result: "pass",
    note: "Requests are JSON or TanStack Start's serialised form, which rebuilds data types only (objects, arrays, dates, maps and the like, never classes or functions). Every input then goes through a zod schema before use, and errors cross back as a code, status and message only.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "parseInput(input, raw?.input)",
      },
      {
        kind: "test",
        path: "src/server/kerbie/request.test.ts",
        contains: "unknown top-level and message fields are refused",
      },
    ],
  },
];
