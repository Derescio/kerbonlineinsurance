// Every audit action, with the entity type it records against. audit() takes the entity type from
// here, so a caller can't pair an action with the wrong one. No imports: the make-admin and
// reset scripts run under plain node and import this file by its .ts path.
export const AUDIT_ACTIONS = {
  "claim.viewed": { entityType: "claim", description: "A staff member opened a claim" },
  "claim.submitted": { entityType: "claim", description: "A customer submitted a claim" },
  "claim.assigned": {
    entityType: "claim",
    description: "A claim was assigned to a staff member, or returned to the queue",
  },
  "claim.status_changed": {
    entityType: "claim",
    description: "A staff member moved a claim to a new status",
  },
  "claim.settlement_recorded": {
    entityType: "claim",
    description: "A staff member recorded a claim's settlement",
  },
  "claim.settlement_updated": {
    entityType: "claim",
    description: "A staff member corrected a claim's settlement",
  },
  "claim.paid": {
    entityType: "claim",
    description: "A staff member marked a claim's payout as paid",
  },
  "claim.replied": {
    entityType: "claim",
    description: "A staff member replied to a customer on a claim",
  },
  "claim.note_added": {
    entityType: "claim",
    description: "A staff member added an internal note to a claim",
  },
  "referral.viewed": { entityType: "quote_item", description: "A staff member opened a referral" },
  "referral.change_viewed": {
    entityType: "policy_change",
    description: "A staff member opened a referred policy change",
  },
  "referral.change_approved": {
    entityType: "policy_change",
    description: "A staff member approved a referred policy change",
  },
  "referral.change_declined": {
    entityType: "policy_change",
    description: "A staff member declined a referred policy change",
  },
  "referral.approved": {
    entityType: "quote_item",
    description: "A staff member approved a referred quote item",
  },
  "referral.declined": {
    entityType: "quote_item",
    description: "A staff member declined a referred quote item",
  },
  "staff.added": { entityType: "user", description: "Someone was made staff" },
  "staff.roles_changed": {
    entityType: "user",
    description: "An admin added or removed a staff member's roles",
  },
  "staff.deactivated": {
    entityType: "user",
    description: "An admin deactivated a staff member, ending their sessions",
  },
  "staff.reactivated": {
    entityType: "user",
    description: "An admin reactivated a deactivated staff member",
  },
  "two_factor.disabled": { entityType: "user", description: "Two-factor was turned off" },
  "sessions.revoked_all": { entityType: "user", description: "Signed out everywhere" },
  "two_factor.reset": {
    entityType: "user",
    description: "Two-factor was reset by an admin script",
  },
  "account.deleted": { entityType: "user", description: "An account was deleted by its owner" },
  "account.closure_requested": {
    entityType: "user",
    description: "A customer asked to close their account",
  },
  "account.closure_cancelled": {
    entityType: "user",
    description: "A customer kept their account",
  },
  "account.closure_held": {
    entityType: "user",
    description: "A closure was held back by an open claim",
  },
  "account.closed": { entityType: "user", description: "An account was closed" },
  "file.viewed": { entityType: "file", description: "A staff member opened a claim file" },
  "review.published": { entityType: "review", description: "A staff member published a review" },
  "review.rejected": {
    entityType: "review",
    description: "A staff member rejected a review, or took a published one down",
  },
  "policy.purchased": { entityType: "policy", description: "A customer bought a policy" },
  "payment.refunded": {
    entityType: "checkout_session",
    description: "A checkout's payment was refunded because it couldn't be honoured",
  },
  "policy.lapsed": {
    entityType: "policy",
    description: "A monthly policy's cover stopped because Stripe couldn't take its payments",
  },
  "policy.resumed": {
    entityType: "policy",
    description: "A lapsed policy's cover resumed once the payment owed went through",
  },
  "customer.phone_changed": {
    entityType: "customer",
    description: "A customer added, changed or removed their mobile number",
  },
  "policy.cancelled_unpaid": {
    entityType: "policy",
    description: "A policy was cancelled because its payments couldn't be taken",
  },
  "policy.address_changed": {
    entityType: "policy",
    description: "A customer changed where their car is kept",
  },
  "policy.driver_added": { entityType: "policy", description: "A customer added a named driver" },
  "policy.driver_removed": {
    entityType: "policy",
    description: "A customer removed a named driver",
  },
  "policy.cover_changed": {
    entityType: "policy",
    description: "A customer changed their cover level, add-ons or voluntary excess",
  },
  "policy.car_changed": {
    entityType: "policy",
    description: "A customer changed the car their policy insures",
  },
  "policy.contents_changed": {
    entityType: "policy",
    description: "A customer changed their home's contents value or valuables",
  },
  "policy.security_changed": {
    entityType: "policy",
    description: "A customer changed their home's locks or alarms",
  },
  "policy.change_referred": {
    entityType: "policy",
    description: "A customer sent a change the rules referred for an underwriter's review",
  },
  "policy.change_withdrawn": {
    entityType: "policy",
    description: "A change waiting for review was withdrawn, by the customer or by a later change",
  },
  "policy.cancellation_scheduled": {
    entityType: "policy",
    description: "A customer chose a day for their policy to end",
  },
  "policy.cancellation_withdrawn": {
    entityType: "policy",
    description: "A customer kept a policy they had scheduled to end",
  },
  "policy.cancelled": {
    entityType: "policy",
    description: "A customer's cancellation was applied and their cover ended",
  },
  "policy.renewal_offered": {
    entityType: "policy",
    description: "Next year's price was worked out and sent to the customer",
  },
  "policy.renewal_updated": {
    entityType: "policy",
    description: "A customer changed their renewal's mileage or auto-renew choice",
  },
  "policy.renewed": {
    entityType: "policy",
    description:
      "A policy was renewed: on the new policy, what it renews; on the old, what renewed it",
  },
  "policy.renewal_lapsed": {
    entityType: "policy",
    description: "A policy ended without a renewal: the customer opted out, or it wasn't paid",
  },
  "import.uploaded": {
    entityType: "import_upload",
    description: "A staff member uploaded a marketing data file for checking",
  },
  "import.accepted": {
    entityType: "import_upload",
    description: "An uploaded marketing data file passed its checks and was stored",
  },
  "import.rejected": {
    entityType: "import_upload",
    description: "An uploaded marketing data file failed its checks; nothing was stored",
  },
  "import.withdrawn": {
    entityType: "import_batch",
    description: "A staff member withdrew a month of imported marketing data",
  },
  "kerbie.switched": {
    entityType: "kerbie_settings",
    description: "Kerbie was switched on or off (the kill switch)",
  },
  "kerbie.cap_changed": {
    entityType: "kerbie_settings",
    description: "Kerbie's global daily spend cap was changed",
  },
  "kerbie.action_decided": {
    entityType: "policy",
    description: "A customer confirmed or cancelled a change Kerbie proposed on a confirm card",
  },
  "audit.verified": {
    entityType: "audit_log",
    description: "An admin checked the audit log hadn't been tampered with",
  },
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
