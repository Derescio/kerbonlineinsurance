import { createSerializationAdapter, isNotFound, isRedirect } from "@tanstack/react-router";

// What a failed permission check looks like (4.5). The browser gets a code and a fixed sentence,
// never the original message or a stack trace.

export type AuthzCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT_OF_INTEREST"
  | "TWO_FACTOR_CHALLENGE"
  | "TWO_FACTOR_REQUIRED"
  | "SESSION_NOT_FRESH"
  | "STAFF_ACCOUNT"
  | "ACCOUNT_CLOSED"
  | "CLOSURE_NOT_OPEN";

const STATUS = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT_OF_INTEREST: 403,
  TWO_FACTOR_CHALLENGE: 401,
  TWO_FACTOR_REQUIRED: 403,
  SESSION_NOT_FRESH: 403,
  STAFF_ACCOUNT: 403,
  ACCOUNT_CLOSED: 403,
  CLOSURE_NOT_OPEN: 404,
} as const satisfies Record<AuthzCode, 401 | 403 | 404>;

const MESSAGE: Record<AuthzCode, string> = {
  UNAUTHENTICATED: "Please log in to continue.",
  FORBIDDEN: "You don't have access to this.",
  NOT_FOUND: "We couldn't find that.",
  CONFLICT_OF_INTEREST: "You can't work on your own policy, claim or quote. Ask a colleague.",
  TWO_FACTOR_CHALLENGE: "Enter your two-factor code to continue.",
  TWO_FACTOR_REQUIRED: "Staff accounts need two-factor. Set it up to continue.",
  SESSION_NOT_FRESH: "Confirm it's you to continue.",
  STAFF_ACCOUNT: "Staff accounts are closed by an admin. Ask an admin to deactivate yours.",
  ACCOUNT_CLOSED: "This account is closed.",
  CLOSURE_NOT_OPEN: "There's no account closure to cancel.",
};

export class AuthzError extends Error {
  readonly code: AuthzCode;
  readonly status: 401 | 403 | 404;

  constructor(code: AuthzCode) {
    super(code);
    this.name = "AuthzError";
    this.code = code;
    this.status = STATUS[code];
  }
}

export type PublicCode = AuthzCode | "RATE_LIMITED" | "IDEMPOTENCY_CONFLICT" | "INTERNAL";

// Both live here, not in their db modules: toPublicError maps them and this file runs in the browser.

/** A rate-limited action (4.5c). `limit()` logs its own refusal. */
export class RateLimitError extends Error {
  readonly action: string;

  constructor(action: string) {
    super(`rate limited: ${action}`);
    this.name = "RateLimitError";
    this.action = action;
  }
}

/** An idempotency key was reused with a different payload (4.5c) */
export class IdempotencyConflictError extends Error {
  constructor() {
    super("idempotency key reused with a different request");
    this.name = "IdempotencyConflictError";
  }
}

export function toPublicError(error: unknown): {
  status: number;
  code: PublicCode;
  message: string;
} {
  if (error instanceof PublicError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  if (error instanceof AuthzError) {
    return { status: error.status, code: error.code, message: MESSAGE[error.code] };
  }
  if (error instanceof RateLimitError) {
    return {
      status: 429,
      code: "RATE_LIMITED",
      message: "You're going a bit fast. Try again in a minute.",
    };
  }
  if (error instanceof IdempotencyConflictError) {
    return {
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
      message: "This form was already sent with different details. Refresh the page and try again.",
    };
  }
  return { status: 500, code: "INTERNAL", message: "Something went wrong. Please try again." };
}

/** What the browser receives for any failure: a fixed sentence, a code and a status */
export class PublicError extends Error {
  readonly code: PublicCode;
  readonly status: number;

  constructor(error: unknown, pub = toPublicError(error)) {
    super(pub.message);
    this.name = "PublicError";
    this.code = pub.code;
    this.status = pub.status;
  }

  static from(pub: { code: PublicCode; status: number; message: string }): PublicError {
    return new PublicError(undefined, pub);
  }
}

/**
 * Sends a PublicError across the server-function boundary as three fields. Without it TanStack
 * serialises any Error as `new Error(message)` and the code and status are lost.
 */
export const publicErrorAdapter = createSerializationAdapter({
  key: "kerb/PublicError",
  test: (v): v is PublicError => v instanceof PublicError,
  toSerializable: (e) => ({ code: e.code, status: e.status, message: e.message }),
  fromSerializable: (pub) => PublicError.from(pub),
});

/**
 * The error to throw out of a server function. TanStack redirects and notFound pass through
 * unchanged; everything else becomes a PublicError, so a database message never reaches the browser.
 */
export function publicErrorFor(error: unknown): Error {
  if (isRedirect(error) || isNotFound(error)) return error as unknown as Error;
  return new PublicError(error);
}

const SQLSTATE = /^[0-9A-Z]{5}$/;
const STRIPE_TYPE = /^Stripe[A-Za-z]+Error$/;
const STRIPE_CODE = /^[a-z_]{1,64}$/;
const PROVIDER_CODE = /^[A-Za-z_:]{1,128}$/;

/**
 * An outside service's own code for a failure, when it gave one (F-036, 8.1b): an error's
 * `providerCode` (Resend's error name, set by the email sender), or a Stripe error's class and
 * code, since Stripe names its errors plain "Error". Codes only: anything that isn't shaped like
 * one is dropped.
 */
function providerCodeOf(error: Error): string | undefined {
  const { providerCode, type, code } = error as {
    providerCode?: unknown;
    type?: unknown;
    code?: unknown;
  };
  let found: string | undefined;
  if (typeof providerCode === "string") found = providerCode;
  else if (typeof type === "string" && STRIPE_TYPE.test(type)) {
    found = typeof code === "string" && STRIPE_CODE.test(code) ? `${type}:${code}` : type;
  }
  return found !== undefined && PROVIDER_CODE.test(found) ? found : undefined;
}

/**
 * The only parts of an unexpected error that are safe to log: its class name, the SQLSTATE when a
 * Postgres error sits in the cause chain, and an outside service's code (F-036). Never the message
 * (Drizzle puts query parameters in it, Stripe part of the key), the stack, `detail` (it holds the
 * conflicting value) or `cause`.
 */
export function logSafeError(error: unknown): {
  name: string;
  pgCode?: string;
  providerCode?: string;
} {
  if (!(error instanceof Error)) return { name: "non-error" };
  let pgCode: string | undefined;
  let providerCode: string | undefined;
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    const code = (current as { code?: unknown }).code;
    if (pgCode === undefined && typeof code === "string" && SQLSTATE.test(code)) pgCode = code;
    providerCode ??= providerCodeOf(current);
    current = current.cause;
  }
  return {
    name: error.name,
    ...(pgCode ? { pgCode } : {}),
    ...(providerCode ? { providerCode } : {}),
  };
}
