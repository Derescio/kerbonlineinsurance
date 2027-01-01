import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V11 Cryptography (reviewed 23 Dec 2026). See results/index.ts.
export const v11: RequirementResult[] = [
  {
    id: "V11.1.1",
    result: "fail",
    note: "Key handling is documented piece by piece: separate secrets per environment, the audit keys' versioned rotation, where each secret lives. But there's no single key-management policy with a lifecycle for every key.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains:
          "To rotate, add `vN` to the list, make it the active version and keep the old ones listed",
      },
    ],
    finding: "F-020",
  },
  {
    id: "V11.1.2",
    result: "fail",
    note: "There's no maintained inventory of the keys, algorithms and certificates in use.",
    evidence: [{ kind: "doc", path: "plan/engineering.md", contains: "## 9. Security" }],
    finding: "F-020",
  },
  {
    id: "V11.2.1",
    result: "pass",
    note: "All cryptography comes from established implementations: Node's crypto and Web Crypto, and the audited noble libraries inside Better Auth. Kerb implements no algorithm itself.",
    evidence: [
      { kind: "code", path: "src/server/kerbie/signing.ts", contains: "crypto.subtle.deriveKey" },
      { kind: "code", path: "src/server/audit/chain.ts", contains: "node:crypto" },
    ],
  },
  {
    id: "V11.2.2",
    result: "fail",
    note: "The audit keys and Kerbie's keys are versioned, so they can change without breaking old data (the rotation dry run proved the audit key's). But BETTER_AUTH_SECRET isn't: the 2FA secrets are encrypted with it and there's no way to re-encrypt them, so rotating it locks out every user with 2FA until each one is reset.",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "Every row records the `key_version` that signed it.",
      },
      {
        kind: "code",
        path: "src/server/kerbie/signing.ts",
        contains: "info: encoder.encode(`kerb:kerbie:${purpose}:v1`)",
      },
      {
        kind: "doc",
        path: "security/rotation-dry-run.md",
        contains: "We couldn't check your code",
      },
    ],
    finding: "F-034",
  },
  {
    id: "V11.2.3",
    result: "pass",
    note: "Everything is at least 128-bit strength: HMAC-SHA-256 with 256-bit keys, audit keys of at least 32 bytes, XChaCha20-Poly1305 for stored 2FA secrets, and TLS 1.2 or 1.3 with AES-GCM.",
    evidence: [
      {
        kind: "code",
        path: "src/server/kerbie/signing.ts",
        contains: '{ name: "HMAC", hash: "SHA-256", length: 256 }',
      },
      { kind: "scan", path: "security/scans/2026-12-23-tls-production.txt", date: "2026-12-23" },
    ],
  },
  {
    id: "V11.3.1",
    result: "pass",
    note: "No ECB or weak padding anywhere: stored secrets use authenticated encryption (XChaCha20-Poly1305) through Better Auth, and Kerb's own code only signs, never encrypts.",
    evidence: [{ kind: "code", path: "src/server/auth/auth.ts", contains: "twoFactor({" }],
  },
  {
    id: "V11.3.2",
    result: "pass",
    note: "Only approved authenticated encryption is used, XChaCha20-Poly1305 for stored 2FA secrets and backup codes and AES-GCM over TLS.",
    evidence: [
      { kind: "scan", path: "security/scans/2026-12-23-tls-production.txt", date: "2026-12-23" },
    ],
  },
  {
    id: "V11.3.3",
    result: "pass",
    note: "The encryption used is authenticated, so tampered ciphertext fails to decrypt (that's why a mismatched auth secret fails 2FA with “invalid tag”).",
    evidence: [
      {
        kind: "doc",
        path: "plan/engineering.md",
        contains: "a mismatch fails 2FA with `invalid tag`",
      },
    ],
  },
  {
    id: "V11.4.1",
    result: "pass",
    note: "SHA-256 for HMACs, key derivation and the audit chain. SHA-1 appears only in the Have I Been Pwned range lookup, which is that service's protocol, not a security use.",
    evidence: [
      { kind: "code", path: "src/server/audit/chain.ts", contains: "createHmac" },
      { kind: "code", path: "src/server/auth/breached-password.ts", contains: "SHA-1" },
    ],
  },
  {
    id: "V11.4.2",
    result: "fail",
    note: "Passwords are hashed with scrypt, an approved password hash, but at Better Auth's default cost (N=16384, r=16, p=1), about a quarter of OWASP's minimum.",
    evidence: [
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: "minPasswordLength: PASSWORD_MIN",
      },
    ],
    finding: "F-021",
  },
  {
    id: "V11.4.3",
    result: "pass",
    note: "Integrity relies on SHA-256 throughout: the audit chain's HMAC links, Kerbie's signatures, the session cookie's signature.",
    evidence: [{ kind: "code", path: "src/server/audit/chain.ts", contains: "sha256" }],
  },
  {
    id: "V11.4.4",
    result: "not-applicable",
    note: "Kerb never derives keys from passwords: its keys are random secrets, and HKDF is applied only to those.",
    evidence: [],
  },
  {
    id: "V11.5.1",
    result: "pass",
    note: "Every unguessable value comes from a secure generator: crypto.getRandomValues for CSP nonces, randomUUID for ids and idempotency keys, Better Auth's generator for tokens and codes.",
    evidence: [
      {
        kind: "code",
        path: "src/server/security-headers.ts",
        contains: "crypto.getRandomValues(new Uint8Array(16))",
      },
      {
        kind: "code",
        path: "src/server/auth/auth.ts",
        contains: 'generateRandomString(10, "A-Z", "0-9")',
      },
    ],
  },
  {
    id: "V11.6.1",
    result: "pass",
    note: "Kerb generates no asymmetric keys and makes no digital signatures; its MACs use HMAC-SHA-256 with random keys of at least 256 bits.",
    evidence: [
      { kind: "doc", path: "plan/engineering.md", contains: "each key at least 32 bytes" },
    ],
  },
];
