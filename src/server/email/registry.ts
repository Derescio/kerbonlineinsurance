import { z } from "zod";

import {
  accountClosedEmail,
  accountDeletedEmail,
  cancellationScheduledEmail,
  cancellationWithdrawnEmail,
  claimReceivedEmail,
  claimUpdatedEmail,
  closureCancelledEmail,
  closureHeldEmail,
  closureRequestedEmail,
  coverLapsedEmail,
  coverResumedEmail,
  existingAccountEmail,
  opsErrorDigestEmail,
  paymentFailedEmail,
  paymentRefundedEmail,
  policyCancelledEmail,
  policyCancelledUnpaidEmail,
  policyChangeApprovedEmail,
  policyChangeDeclinedEmail,
  policyChangedEmail,
  policyConfirmedEmail,
  referralApprovedEmail,
  referralDeclinedEmail,
  renewalConfirmedEmail,
  renewalOfferedEmail,
  renewalPaymentNeededEmail,
  resetPasswordEmail,
  type EmailContent,
  verifyEmail,
} from "./templates";

// Every email Kerb sends, by name (4.11, spec call 7). An email job stores the name and its
// parameters, not the message, and the message is built when the job runs.

const nameAndUrl = z.object({ name: z.string(), url: z.string() });
const none = z.object({});
const cancellation = z.object({
  name: z.string(),
  policyReference: z.string(),
  endsOn: z.string(),
  refundLine: z.string(),
  url: z.string(),
});

/** Checks the parameters, then builds the message */
function entry<S extends z.ZodType>(
  params: S,
  build: (p: z.infer<S>) => EmailContent,
): (raw: Record<string, string>) => EmailContent {
  return (raw) => build(params.parse(raw));
}

export const EMAIL_TEMPLATES = {
  verify_email: entry(nameAndUrl, verifyEmail),
  reset_password: entry(nameAndUrl, resetPasswordEmail),
  existing_account: entry(nameAndUrl, existingAccountEmail),
  account_deleted: entry(none, accountDeletedEmail),
  closure_requested: entry(z.object({ closesOn: z.string() }), closureRequestedEmail),
  closure_cancelled: entry(none, closureCancelledEmail),
  closure_held: entry(z.object({ claimReference: z.string() }), closureHeldEmail),
  account_closed: entry(none, accountClosedEmail),
  policy_confirmed: entry(
    z.object({
      name: z.string(),
      policyReference: z.string(),
      car: z.string(),
      home: z.string().optional(),
      startsOn: z.string(),
      endsOn: z.string(),
      amount: z.string(),
      url: z.string(),
    }),
    policyConfirmedEmail,
  ),
  policy_changed: entry(
    z.object({
      name: z.string(),
      policyReference: z.string(),
      summary: z.string(),
      headline: z.string().optional(),
      priceLine: z.string(),
      url: z.string(),
    }),
    policyChangedEmail,
  ),
  payment_refunded: entry(
    z.object({ name: z.string(), reason: z.string(), url: z.string() }),
    paymentRefundedEmail,
  ),
  payment_failed: entry(nameAndUrl, paymentFailedEmail),
  claim_received: entry(
    z.object({ name: z.string(), reference: z.string(), policyLine: z.string(), url: z.string() }),
    claimReceivedEmail,
  ),
  claim_updated: entry(
    z.object({ name: z.string(), reference: z.string(), status: z.string(), url: z.string() }),
    claimUpdatedEmail,
  ),
  referral_approved: entry(
    z.object({
      name: z.string(),
      quoteReference: z.string(),
      items: z.string(),
      total: z.string(),
      validUntil: z.string(),
      url: z.string(),
    }),
    referralApprovedEmail,
  ),
  referral_declined: entry(
    z.object({
      name: z.string(),
      quoteReference: z.string(),
      items: z.string(),
      url: z.string(),
    }),
    referralDeclinedEmail,
  ),
  policy_change_approved: entry(
    z.object({
      name: z.string(),
      policyReference: z.string(),
      change: z.string(),
      confirmBy: z.string(),
      url: z.string(),
    }),
    policyChangeApprovedEmail,
  ),
  policy_change_declined: entry(
    z.object({
      name: z.string(),
      policyReference: z.string(),
      change: z.string(),
      reason: z.string(),
      url: z.string(),
    }),
    policyChangeDeclinedEmail,
  ),
  cover_lapsed: entry(nameAndUrl, coverLapsedEmail),
  cover_resumed: entry(nameAndUrl, coverResumedEmail),
  policy_cancelled_unpaid: entry(nameAndUrl, policyCancelledUnpaidEmail),
  cancellation_scheduled: entry(cancellation, cancellationScheduledEmail),
  cancellation_withdrawn: entry(
    z.object({ name: z.string(), policyReference: z.string(), url: z.string() }),
    cancellationWithdrawnEmail,
  ),
  policy_cancelled: entry(cancellation, policyCancelledEmail),
  renewal_offered: entry(
    z.object({
      name: z.string(),
      thing: z.string(),
      policyReference: z.string(),
      thisYear: z.string(),
      nextYear: z.string(),
      reasonLine: z.string(),
      paymentLine: z.string(),
      url: z.string(),
    }),
    renewalOfferedEmail,
  ),
  renewal_confirmed: entry(
    z.object({
      name: z.string(),
      thing: z.string(),
      policyReference: z.string(),
      startsOn: z.string(),
      amount: z.string(),
      url: z.string(),
      hasCertificate: z.enum(["yes", "no"]).optional(),
    }),
    renewalConfirmedEmail,
  ),
  ops_error_digest: entry(
    z.object({
      jobs: z.string(),
      jobsAverage: z.string(),
      signIns: z.string(),
      signInsAverage: z.string(),
    }),
    opsErrorDigestEmail,
  ),
  renewal_payment_needed: entry(
    z.object({ name: z.string(), thing: z.string(), endsOn: z.string(), url: z.string() }),
    renewalPaymentNeededEmail,
  ),
};

export type EmailTemplate = keyof typeof EMAIL_TEMPLATES;

export const EMAIL_TEMPLATE_NAMES = Object.keys(EMAIL_TEMPLATES) as [
  EmailTemplate,
  ...EmailTemplate[],
];

/** Builds the message; throws on missing or wrong parameters */
export function renderEmail(template: EmailTemplate, params: Record<string, string>): EmailContent {
  return EMAIL_TEMPLATES[template](params);
}
