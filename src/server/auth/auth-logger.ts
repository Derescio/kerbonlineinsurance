import type { BetterAuthOptions } from "better-auth";

import { logSafeError } from "./errors";

type Logger = NonNullable<BetterAuthOptions["logger"]>;

// Better Auth's own logger prints each argument in full, and a failed query's error carries its
// parameters: when the database refused a session lookup, the session token went to the function
// logs (F-035, 8.1b). Its messages are its own fixed strings ("INTERNAL_SERVER_ERROR"), so they're
// kept; an argument is kept only as an error's name and codes (logSafeError), never its message,
// params or cause.

export const authLogger: Logger = {
  log(level, message, ...args) {
    const errors = args.filter((arg): arg is Error => arg instanceof Error).map(logSafeError);
    const line = ["[better-auth]", level, message, ...errors];
    if (level === "error") console.error(...line);
    else if (level === "warn") console.warn(...line);
    else console.info(...line);
  },
};
