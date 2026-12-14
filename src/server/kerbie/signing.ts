// Kerbie's two signatures (7.2, decisions 8, 9 and 11), each with its own key derived from
// BETTER_AUTH_SECRET by HKDF, so one can never pass as the other and no new secret is needed.
// - Replies: history lives in the browser until 7.3, so the server signs each finished reply and
//   refuses any earlier "Kerbie reply" it didn't sign.
// - The bot-check pass: a guest passes Turnstile once, then carries a signed 2-hour cookie.

export const REPLY_MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** The panel stops sending a reply 5 minutes before the server would refuse it */
export const PANEL_REPLY_CUTOFF_MS = REPLY_MAX_AGE_MS - 5 * 60 * 1000;
export const PASS_MAX_AGE_S = 2 * 60 * 60;
export const PASS_COOKIE = "kerbie_pass";

type Purpose = "reply-sig" | "turnstile-pass";

const encoder = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();

function secret(): string {
  const value = process.env.BETTER_AUTH_SECRET?.trim();
  if (!value || value.length < 32) throw new Error("BETTER_AUTH_SECRET is missing or too short");
  return value;
}

function keyFor(purpose: Purpose): Promise<CryptoKey> {
  const base = secret();
  const id = `${purpose}\0${base}`;
  let key = keys.get(id);
  if (!key) {
    key = (async () => {
      const material = await crypto.subtle.importKey("raw", encoder.encode(base), "HKDF", false, [
        "deriveKey",
      ]);
      return crypto.subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: new Uint8Array(),
          info: encoder.encode(`kerb:kerbie:${purpose}:v1`),
        },
        material,
        { name: "HMAC", hash: "SHA-256", length: 256 },
        false,
        ["sign", "verify"],
      );
    })();
    keys.set(id, key);
  }
  return key;
}

function toB64url(bytes: ArrayBuffer): string {
  return Buffer.from(bytes).toString("base64url");
}

async function sign(purpose: Purpose, message: string): Promise<string> {
  return toB64url(await crypto.subtle.sign("HMAC", await keyFor(purpose), encoder.encode(message)));
}

/** HMAC verify compares in constant time */
async function verify(purpose: Purpose, message: string, sig: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(sig)) return false;
  return crypto.subtle.verify(
    "HMAC",
    await keyFor(purpose),
    Buffer.from(sig, "base64url"),
    encoder.encode(message),
  );
}

export function signReply(text: string, at: number): Promise<string> {
  return sign("reply-sig", `${at}\n${text}`);
}

export async function verifyReply(text: string, meta: unknown, now: number): Promise<boolean> {
  if (!meta || typeof meta !== "object") return false;
  const { sig, at } = meta as { sig?: unknown; at?: unknown };
  if (typeof sig !== "string" || typeof at !== "number" || !Number.isFinite(at)) return false;
  if (at > now + 60_000 || now - at >= REPLY_MAX_AGE_MS) return false;
  return verify("reply-sig", `${at}\n${text}`, sig);
}

export async function issuePass(now: number): Promise<string> {
  const expiry = now + PASS_MAX_AGE_S * 1000;
  return `${expiry}.${await sign("turnstile-pass", String(expiry))}`;
}

export async function verifyPass(value: string | undefined, now: number): Promise<boolean> {
  const match = value ? /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(value) : null;
  if (!match) return false;
  const expiry = Number(match[1]);
  if (expiry <= now) return false;
  return verify("turnstile-pass", match[1]!, match[2]!);
}

export function passCookie(value: string): string {
  return `${PASS_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/api/kerbie; Max-Age=${PASS_MAX_AGE_S}`;
}
