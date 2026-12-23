import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V2 Validation and Business Logic (reviewed 23 Dec 2026). See results/index.ts.
export const v02: RequirementResult[] = [
  {
    id: "V2.1.1",
    result: "pass",
    note: "Every input's rules are written down as a zod schema next to the feature (the shape, formats, lengths and allowed values), and the engineering guide says how writes validate them.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "Writes use no zod `inputValidator`." },
      {
        kind: "code",
        path: "src/features/claims/schema.ts",
        contains: "export const detailsSubmitSchema",
      },
    ],
  },
  {
    id: "V2.1.2",
    result: "pass",
    note: "The specs write down the rules across fields (a licence not before the driver's 17th birthday, an incident inside the policy's dates, chips that belong to the claim's product), and tests pin them.",
    evidence: [
      {
        kind: "doc",
        path: "plan/phases/05-quote/03-driver-steps.md",
        contains: "not before the driver's 17th birthday",
      },
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains: "refuses a day before starts_on or after today, with a field error on day",
      },
    ],
  },
  {
    id: "V2.1.3",
    result: "fail",
    note: "Limits exist for everything that costs something, per user or hashed IP (quote saves and payments, reviews, uploads, claim messages, sign-in and 2FA, Kerbie's burst, daily quota and global spend cap), but they're set next to each feature, and the guide lists only some of the numbers.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "## 10. Rate limiting" },
      {
        kind: "code",
        path: "src/server/data/rate-limit-rules.ts",
        contains: "export const QUOTE_PAY_RULE",
      },
    ],
    finding: "F-027",
  },
  {
    id: "V2.2.1",
    result: "pass",
    note: "Validation is positive: enums for every choice, regex patterns for references and postcodes, and ranges for numbers and dates. Anything else is refused.",
    evidence: [
      {
        kind: "code",
        path: "src/features/claims/schema.ts",
        contains: "policyReference: z.string().regex(/^KRB-[0-9]{6}$/)",
      },
      {
        kind: "test",
        path: "src/server/data/files.int.test.ts",
        contains: "refuses an unknown kind as a validation failure",
      },
    ],
  },
  {
    id: "V2.2.2",
    result: "pass",
    note: "The server validates every write after its access check (defineWrite); the browser's checks are only for helpful messages.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "How every protected write is declared",
      },
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains: "refuses a location over 200 characters written outside the steps",
      },
    ],
  },
  {
    id: "V2.2.3",
    result: "pass",
    note: "Combinations are checked at the server: a driver's age against their licence date, a claim's chips against its product, a home claim with no registration.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains: "refuses homeUninhabitable on a car claim",
      },
      {
        kind: "test",
        path: "src/features/quote/schemas/driver-steps.test.ts",
        contains: "accepts a driver who is 17 today and refuses one who is 17 tomorrow",
      },
    ],
  },
  {
    id: "V2.3.1",
    result: "pass",
    note: "Flows run in order at the server: a claim can't be submitted until its details are complete, a sent claim can't be edited, and a quote can only be paid once it's priced and saved.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains: "draft mode saves blanks; submit mode needs day, location and description",
      },
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains: "delete and save refuse a submitted claim",
      },
    ],
  },
  {
    id: "V2.3.2",
    result: "pass",
    note: "The documented limits are enforced and tested, counting files still uploading: 10 photos and 5 PDFs per claim, 3 photos per review, 60 upload starts an hour.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/files.int.test.ts",
        contains: "refuses an 11th photo and a 6th PDF, counting pending files",
      },
      {
        kind: "test",
        path: "src/server/data/files.int.test.ts",
        contains: "takes 60 requests an hour, refused ones included",
      },
    ],
  },
  {
    id: "V2.3.3",
    result: "pass",
    note: "Every write runs in one database transaction; an error part-way rolls the whole operation back, audit row and notification included.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/define.ts",
        contains: "withTx(getDb(), (tx) => run(known, parsed.data, tx))",
      },
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains: "an error after the update rolls back everything",
      },
    ],
  },
  {
    id: "V2.3.4",
    result: "pass",
    note: "Row locks and idempotency keys stop double-booking: two starts make one draft, two submits make one claim, and the 10th photo slot can't be taken twice.",
    evidence: [
      {
        kind: "test",
        path: "src/server/data/claim-drafts.int.test.ts",
        contains:
          "two submits at once with different keys make one claim, one event, one audit row, one email",
      },
      {
        kind: "test",
        path: "src/server/data/files.int.test.ts",
        contains: "waits on the claim while another tab takes the 10th place, then refuses",
      },
    ],
  },
  {
    id: "V2.3.5",
    result: "fail",
    note: "One claims handler can set a settlement and mark it paid alone, so a payout has no second approver, whatever its size. Staff need a fresh 2FA code and every step is audited, but nobody else signs off.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/claims-staff.ts",
        contains: "export const staffMarkPaid",
      },
    ],
    finding: "F-001",
    why: "Kerb pays out claims: a second approver on large payouts is the control a payments site is expected to have.",
  },
  {
    id: "V2.4.1",
    result: "pass",
    note: "Writes that cost something are rate limited per user or hashed IP, Turnstile guards sign-up, reset, reviews and a guest's first Kerbie message, and Kerbie has a daily quota and spend cap.",
    evidence: [
      {
        kind: "code",
        path: "src/server/data/rate-limit-rules.ts",
        contains: "export const KERBIE_BURST_RULE",
      },
      {
        kind: "test",
        path: "src/server/data/files.int.test.ts",
        contains: "takes 60 requests an hour, refused ones included",
      },
    ],
  },
];
