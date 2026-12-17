// The closed sets Postgres checks (`CHECK (column in (...))`). Zod schemas and UI code import these
// rather than repeating the strings.

export const products = ["car", "home", "business"] as const;
export type Product = (typeof products)[number];

// data_uploader (6.12) uploads marketing data for the pipeline and sees nothing else
export const staffRoles = ["claims_handler", "admin", "data_uploader"] as const;
export type StaffRole = (typeof staffRoles)[number];

export const quoteStatuses = [
  "draft",
  "priced",
  "referred",
  "declined",
  "accepted",
  "expired",
  // A renewal priced 30 days out, waiting for its payment (6.3e, decision 1)
  "renewal_offered",
] as const;
export const underwritingOutcomes = ["quoted", "referred", "declined"] as const;
// Why an item was referred or declined (5.4, spec decision 8). Rule types are code; the numbers that
// trigger them are rating-version data.
export const reasonCodes = [
  "outside_cover_area",
  "vehicle_value_too_high",
  "young_driver_high_group",
  "high_insurance_group",
  "high_vehicle_value",
  "past_claims",
  "new_licence_high_group",
  "driver_age",
  "rebuild_cost_too_high",
  "high_rebuild_cost",
  "high_contents_value",
  "old_property",
  "high_turnover",
  "many_employees",
  "high_risk_employees",
  "premium_above_max",
  // A replacement car the policy's rating version has no band for (6.11b, decision 17)
  "vehicle_not_rated",
] as const;
export type ReasonCode = (typeof reasonCodes)[number];
// `scheduled`: published, not yet in force (6.3e, decision 15)
export const ratingVersionStatuses = ["draft", "scheduled", "active", "retired"] as const;
export const paymentPlans = ["annual", "monthly"] as const;
export const paymentStatuses = ["scheduled", "succeeded", "failed", "refunded"] as const;
export const checkoutSessionStatuses = ["open", "completed", "expired", "refunded"] as const;

export const fuelTypes = ["petrol", "diesel", "hybrid", "electric"] as const;
export const vehicleUsages = ["social", "commuting", "business"] as const;
export const overnightLocations = ["garage", "driveway", "street"] as const;
export const propertyTypes = ["detached", "semi", "terraced", "flat", "bungalow"] as const;
export const lockTypes = ["standard", "five_lever", "multipoint"] as const;
// A home's answers that aren't rated, and its past claims (5.7, decision 10)
export const windowLockTypes = ["all_accessible", "some", "none"] as const;
export const alarmTypes = ["none", "installed_unmonitored", "monitored"] as const;
export type LockType = (typeof lockTypes)[number];
export type WindowLockType = (typeof windowLockTypes)[number];
export type AlarmType = (typeof alarmTypes)[number];
export const homeClaimTypes = [
  "escape_of_water",
  "theft",
  "accidental_damage",
  "storm_flood",
  "fire",
  "subsidence",
  "other",
] as const;
export const priorClaimStatuses = ["settled", "open", "withdrawn"] as const;
// Car's answers kept from 5.7c (decisions 1 and 2): a car incident's type and fault, and each
// driver's licence, employment status and relationship to the policyholder
export const carClaimTypes = [
  "collision",
  "theft",
  "fire",
  "vandalism",
  "windscreen",
  "other",
] as const;
export const faultTypes = ["at_fault", "not_at_fault", "undecided"] as const;
export const licenceTypes = ["full_uk", "full_eu"] as const;
export const employmentStatuses = [
  "employed",
  "self_employed",
  "retired",
  "unemployed",
  "student",
  "homemaker",
] as const;
export type EmploymentStatus = (typeof employmentStatuses)[number];
export const relationshipTypes = [
  "spouse",
  "partner",
  "parent",
  "child",
  "sibling",
  "other_relative",
  "friend",
] as const;

// Reference data (4.8)
export const bodyStyles = [
  "hatchback",
  "saloon",
  "estate",
  "suv",
  "coupe",
  "convertible",
  "mpv",
] as const;
export type BodyStyle = (typeof bodyStyles)[number];
export const transmissions = ["manual", "automatic"] as const;
export type Transmission = (typeof transmissions)[number];
export type FuelType = (typeof fuelTypes)[number];
export const coverLevels = ["essential", "comprehensive", "plus"] as const;
export type CoverLevel = (typeof coverLevels)[number];
export const lookupKinds = ["postcode_area", "occupation", "trade"] as const;
export type LookupKind = (typeof lookupKinds)[number];

export const policyStatuses = ["active", "cancelled", "lapsed"] as const;
export type PolicyStatus = (typeof policyStatuses)[number];
// Policy changes (6.3b, decision 8; car and home kinds added by 6.3c, decision 1; cancellation and
// its scheduled and withdrawn statuses by 6.3d, decisions 1 and 5)
export const policyChangeKinds = [
  "address",
  "driver_added",
  "driver_removed",
  "cover",
  "car_replaced",
  "home_contents",
  "home_security",
  "cancellation",
] as const;
export type PolicyChangeKind = (typeof policyChangeKinds)[number];
export const policyChangeStatuses = [
  "priced",
  "awaiting_payment",
  "applied",
  "failed",
  "abandoned",
  "refused",
  "scheduled",
  "withdrawn",
  // A referred change sent for review, then a handler's decision on it (6.11b, decisions 2 and 8)
  "referred",
  "approved",
  "declined",
] as const;
export type PolicyChangeStatus = (typeof policyChangeStatuses)[number];
// Kerbie's action tools and what became of each proposal (7.5, decisions 1 and 13)
export const kerbieActionTools = [
  "addDriver",
  "changeAddons",
  "changeAddress",
  "removeDriver",
] as const;
export type KerbieActionTool = (typeof kerbieActionTools)[number];
export const kerbieActionStatuses = [
  "proposed",
  "confirmed",
  "cancelled",
  "expired",
  "refused",
  "sent_for_review",
] as const;
export type KerbieActionStatus = (typeof kerbieActionStatuses)[number];
// What a policy approval covers (6.11b, decision 14)
// "policy" is the whole risk: past claims and the premium maximum, which no one subject carries
export const approvalSubjects = ["vehicle", "driver", "property", "business", "policy"] as const;
export type ApprovalSubject = (typeof approvalSubjects)[number];
// Why a customer cancels (6.3d, decision 7), in the dialog's order. Codes only: no free text.
export const CANCELLATION_REASONS = [
  "sold_or_moved",
  "cheaper_elsewhere",
  "no_longer_needed",
  "unhappy",
  "other",
] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];
export const policyChangeSettlements = ["charge", "refund", "instalments", "none"] as const;
export type PolicyChangeSettlement = (typeof policyChangeSettlements)[number];

export const claimStatuses = [
  "draft",
  "received",
  "assessing",
  "approved",
  "declined",
  "settled",
] as const;
// Car's four, then home's own (6.4, decision 2): home reuses `theft` ("Burglary or theft") and `other`
export const incidentTypes = [
  "collision",
  "theft",
  "glass",
  "other",
  "escape_of_water",
  "fire",
  "storm",
  "accidental_damage",
] as const;
export type IncidentType = (typeof incidentTypes)[number];
export const claimEventTypes = [
  "submitted",
  "status_changed",
  "details_checked",
  "note",
  "file_added",
  "settlement_scheduled",
  "settlement_paid",
] as const;
/** Why a handler declined a claim (6.10, decision 12): a fixed list, so Phase 9 can count them */
export const CLAIM_DECLINE_REASONS = [
  "not_covered",
  "below_excess",
  "outside_cover_dates",
  "not_enough_evidence",
  "misrepresentation",
  "duplicate",
] as const;
export type ClaimDeclineReason = (typeof CLAIM_DECLINE_REASONS)[number];
export const claimEventVisibilities = ["customer", "internal"] as const;
export const messageSenderKinds = ["customer", "staff"] as const;
export const settlementStatuses = ["scheduled", "paid"] as const;

export const reviewStatuses = ["pending", "published", "rejected"] as const;
export type ReviewStatus = (typeof reviewStatuses)[number];

/** Why a review isn't published (6.8, decision 6): a fixed list, so Phase 9 can count them */
export const reviewRejectReasons = [
  "personal_details",
  "offensive",
  "not_about_kerb",
  "advertising",
  "unsuitable_photo",
] as const;
export type ReviewRejectReason = (typeof reviewRejectReasons)[number];

/** What a review is about (6.7, decision 4): ticked on the form, for Phase 9's rating by topic */
export const reviewTags = [
  "price",
  "buying_online",
  "customer_service",
  "making_changes",
  "claims",
  "renewal",
] as const;
export type ReviewTag = (typeof reviewTags)[number];

export const jobStatuses = ["queued", "running", "done", "failed", "dead"] as const;

// Kerbie's usage rows (7.3, decision 1). 7.7 adds `review_check` to the tasks.
export const aiUsageActors = ["guest", "customer", "staff"] as const;
// A topic row is Haiku labelling the question after the reply (7.4b, decision 7)
export const aiUsageTasks = ["chat", "topic"] as const;
// What a Kerbie question was about (7.4b, decision 1; Damion, 16 Dec 2026): Kerb's own topics,
// products Kerb doesn't sell yet, then the rest. `unlabelled` is the labeller failing, never offered
export const kerbieTopics = [
  "car_cover",
  "home_cover",
  "excess",
  "claims",
  "payments",
  "renewals",
  "policy_changes",
  "documents",
  "quotes",
  "reviews",
  "van",
  "motorbike",
  "pet",
  "travel",
  "life",
  "landlord",
  "business",
  "account",
  "complaints",
  "off_topic",
  "other",
  "unlabelled",
] as const;
export type KerbieTopic = (typeof kerbieTopics)[number];
export const kerbieTopicActors = ["guest", "customer"] as const;
export const aiUsageOutcomes = ["ok", "length", "aborted", "error"] as const;

// Uploads (4.10). Kerbie's `kerbie_image` arrives with the chat tables in Phase 7.
export const fileKinds = ["claim_photo", "claim_document", "review_photo", "data_import"] as const;
export type FileKind = (typeof fileKinds)[number];
export const fileStatuses = ["pending", "ready", "rejected", "deleted"] as const;
export type FileStatus = (typeof fileStatuses)[number];
// What is stored: photos re-encoded in the browser (JPEG where the browser can't encode WebP), PDFs as uploaded
// A staff import (6.12) is an .xlsx workbook or a CSV, stored as uploaded
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const fileMimes = [
  "image/webp",
  "image/jpeg",
  "application/pdf",
  XLSX_MIME,
  "text/csv",
] as const;
export type FileMime = (typeof fileMimes)[number];

// security_events.type (4.4, 4.6)
export const SECURITY_EVENT_TYPES = [
  "sign_up",
  "sign_in",
  "sign_in_failed",
  // A correct password on an email that isn't confirmed yet (4.4b)
  "sign_in_unverified",
  "rate_limited",
  "sign_out",
  "password_reset_requested",
  "password_reset",
  "email_verified",
  "google_linked",
  "google_link_refused",
  "password_removed_on_link",
  // Two-factor and sessions (4.6)
  "two_factor_enabled",
  "two_factor_disabled",
  "backup_codes_regenerated",
  "two_factor_passed",
  "two_factor_failed",
  "signed_out_everywhere",
  "sessions_revoked_on_password_change",
] as const;

export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

// Where a quote came from (6.14). Moved forward by 6.12, whose marketing_spend channels are the
// paid ones here.
export const ACQUISITION_CHANNELS = [
  "comparison_site",
  "paid_search",
  "paid_social",
  "affiliate",
  "email",
  "organic",
  "direct",
] as const;
export type AcquisitionChannel = (typeof ACQUISITION_CHANNELS)[number];

// Where a paid channel's money went (6.12, added on Damion's question "which paid social performed
// best?"): marketing_spend.platform, and 6.14's acquisition_platform from utm_source. `other` goes
// with any paid channel.
export const PLATFORMS_BY_CHANNEL = {
  paid_search: ["google", "bing"],
  paid_social: ["meta", "tiktok", "linkedin", "snapchat", "pinterest", "x"],
  affiliate: ["awin", "cj", "impact"],
} as const;
export const AD_PLATFORMS = [...Object.values(PLATFORMS_BY_CHANNEL).flat(), "other"] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];

// The price comparison sites' keys (6.12 comparison_site_fees.site; 6.14's referrer matching and
// acquisition_campaign use the same)
export const COMPARISON_SITES = [
  "comparethemarket",
  "gocompare",
  "moneysupermarket",
  "confused",
] as const;
export type ComparisonSite = (typeof COMPARISON_SITES)[number];

// Staff spreadsheet imports (6.12)
export const IMPORT_DATASETS = [
  "marketing_spend",
  "comparison_site_fees",
  "email_campaigns",
] as const;
export type ImportDataset = (typeof IMPORT_DATASETS)[number];
export const importFormats = ["xlsx", "csv"] as const;
export type ImportFormat = (typeof importFormats)[number];
export const importUploadStatuses = ["checking", "accepted", "rejected"] as const;
export type ImportUploadStatus = (typeof importUploadStatuses)[number];
export const importBatchStatuses = ["ready", "withdrawn", "superseded"] as const;
export type ImportBatchStatus = (typeof importBatchStatuses)[number];
