import type { Db, JobRow } from "#/server/data/job-rows";
import type { jobStatuses } from "#/server/db/schema/values";
import type { SendEmail } from "#/server/email/send";
import type { StripeClient } from "#/server/payments/stripe";

// The shapes the jobs runner and its handlers share (4.11).

export type JobType =
  | "email.send"
  | "account.closures"
  | "payments.lapsed_cancellations"
  | "policies.scheduled_cancellations"
  | "policies.renewals"
  | "payments.retry_invoice"
  | "uploads.cleanup"
  | "housekeeping.expired_rows"
  | "audit.anchor"
  // Checks an uploaded import file (6.12)
  | "imports.check"
  // The operator's daily failure digest (8.1b, F-033)
  | "ops.error_digest";

export type { JobRow };
export type JobStatus = (typeof jobStatuses)[number];

export interface JobDeps {
  sendEmail: SendEmail;
  /** Keeps work alive after the response (Vercel's waitUntil); tests await it themselves */
  defer: (work: Promise<unknown>) => void;
  /**
   * Leave email jobs queued, for a run that really sends them: the dev scripts without
   * SEND_EMAILS=1, so a run never marks someone's pending email done unsent
   */
  holdEmails?: boolean;
  /** The Stripe client for the payment jobs (5.6b); getStripe() when unset, the fake in tests */
  stripe?: StripeClient;
}

/** A skip ends the job `done`, with the reason in `last_error` (e.g. a link that has expired) */
export type HandlerResult = void | { skipped: string };

/** Throws to fail the attempt; must be safe to run twice (engineering.md §11) */
export type Handler = (
  job: JobRow,
  ctx: { db: Db; deps: JobDeps; now: Date },
) => Promise<HandlerResult>;
