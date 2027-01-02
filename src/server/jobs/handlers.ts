import { anchorHandler } from "#/server/audit/anchor";
import { importsCheckHandler } from "#/server/imports/job";
import { retryInvoiceHandler } from "#/server/payments/charge";

import {
  cleanupHandler,
  closuresHandler,
  housekeepingHandler,
  lapsedCancellationsHandler,
  renewalsHandler,
  scheduledCancellationsHandler,
} from "./daily";
import { emailHandler } from "./email";
import { errorDigestHandler } from "./error-digest";
import type { Handlers } from "./runner";

// Which handler runs each job type (4.11). Each handler lives next to the code it drives, and is a
// function declaration, so this object can be built while an import cycle through runner.ts is
// still loading.

export const HANDLERS: Handlers = {
  "email.send": emailHandler,
  "account.closures": closuresHandler,
  "payments.lapsed_cancellations": lapsedCancellationsHandler,
  "policies.scheduled_cancellations": scheduledCancellationsHandler,
  "policies.renewals": renewalsHandler,
  "payments.retry_invoice": retryInvoiceHandler,
  "uploads.cleanup": cleanupHandler,
  "housekeeping.expired_rows": housekeepingHandler,
  "audit.anchor": anchorHandler,
  "imports.check": importsCheckHandler,
  "ops.error_digest": errorDigestHandler,
};
