import type { WriteResult } from "#/lib/validation";
import type { JsonValue } from "#/server/audit/chain";
import type {
  Product,
  ReviewRejectReason,
  ReviewStatus,
  ReviewTag,
  StaffRole,
} from "#/server/db/schema/values";

// What the staff console and the review queue receive (6.8). Types and copy only, so the shared
// UI can import them without pulling in a server module.

/** A staff change made from a stale page (6.8b, decision 7) */
export const STAFF_CHANGED = "This person changed while you were looking. Reload to see them.";

/** A staff change from a session whose code is over 2 hours old: open "Confirm it's you" (6.8b) */
export const NOT_FRESH = "Confirm it's you to continue.";

export const REVIEW_CHANGED = "This review changed while you were looking. Reload to see it.";

export interface ModerationReview {
  id: string;
  rating: number;
  tags: ReviewTag[];
  title: string;
  body: string;
  status: ReviewStatus;
  reason: ReviewRejectReason | null;
  /** "Jane C." */
  shownAs: string;
  product: Product;
  reference: string;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  moderatedAt: Date | null;
  photos: { id: string; thumbUrl: string | null }[];
}

/** Where the next page starts: the sort time, truncated to milliseconds, and the id */
export interface ReviewCursor {
  at: string;
  id: string;
}

export interface ReviewPage {
  reviews: ModerationReview[];
  next: ReviewCursor | null;
}

export interface ReviewCounts {
  pending: number;
  published: number;
  rejected: number;
}

export interface StaffConsoleData {
  displayName: string;
  initials: string;
  roleLabel: string;
  /** One entry per built tool; null when the person may not use it */
  nav: {
    /** Open claims nobody holds (6.10, decision 2) */
    claims: {
      unassigned: number;
      /** Admins: reassign and the Handler filter */ canAssign: boolean;
    } | null;
    /** Referred quote items waiting for a decision (6.11, decision 2) */
    referrals: { waiting: number } | null;
    /** Staff spreadsheet imports (6.12) */
    imports: Record<string, never> | null;
    reviews: { pending: number } | null;
    staff: Record<string, never> | null;
    audit: Record<string, never> | null;
  };
}

/** How each role reads, in the console and on the staff page (6.8b) */
export const ROLE_LABELS: Record<StaffRole, string> = {
  admin: "Admin",
  claims_handler: "Claims handler",
  data_uploader: "Data uploader",
};

/** One row of the staff page (6.8b, decision 2) */
export interface StaffMember {
  userId: string;
  displayName: string;
  staffCode: string;
  email: string;
  roles: StaffRole[];
  startedAt: Date;
  deactivatedAt: Date | null;
  /** The admin looking at the page */
  isYou: boolean;
}

export type StaffStatus = "active" | "deactivated";

export interface StaffListing {
  members: StaffMember[];
  counts: { active: number; deactivated: number };
}

/** What a decision sends: the review as the admin saw it (6.8, decision 8) */
export interface DecisionInput {
  reviewId: string;
  seenUpdatedAt: string;
  seenPhotoIds: string[];
}

export type RejectInput = DecisionInput & {
  from: "pending" | "published";
  reason: ReviewRejectReason;
};

export type DecisionResult =
  | { ok: true; data: { reviewId: string; status: "published" | "rejected" } }
  | { ok: false; error: { message: string } };

/** The queue's server calls, passed in by the route so the components import no server module */
export interface QueueActions {
  approve: (input: DecisionInput, idempotencyKey: string) => Promise<DecisionResult>;
  reject: (input: RejectInput, idempotencyKey: string) => Promise<DecisionResult>;
  loadMore: (status: ReviewStatus, after: ReviewCursor) => Promise<ReviewPage>;
  photoUrl: (fileId: string) => Promise<{ url: string }>;
}

/** What the staff page's writes send (6.8b, decision 8) */
export interface AddStaffInput {
  email: string;
  displayName: string;
  roles: StaffRole[];
}

export interface ChangeRolesInput {
  userId: string;
  seenRoles: StaffRole[];
  roles: StaffRole[];
}

/** The staff page's server calls, passed in by the route so the components import no server module */
export interface StaffActions {
  add: (
    input: AddStaffInput,
    idempotencyKey: string,
  ) => Promise<WriteResult<{ userId: string; staffCode: string; roles: StaffRole[] }>>;
  changeRoles: (
    input: ChangeRolesInput,
    idempotencyKey: string,
  ) => Promise<WriteResult<{ userId: string; roles: StaffRole[] }>>;
  deactivate: (
    userId: string,
    idempotencyKey: string,
  ) => Promise<WriteResult<{ userId: string; revokedSessions: number; returnedClaims: number }>>;
  reactivate: (
    userId: string,
    idempotencyKey: string,
  ) => Promise<WriteResult<{ userId: string; roles: StaffRole[] }>>;
  openClaimCount: (userId: string) => Promise<{ count: number }>;
}

/** The audit log's filters, as the URL holds them (6.8c, decision 2) */
export interface AuditFilters {
  /** A user id: rows they did, and rows about their account */
  person?: string;
  /** One action (`staff.added`) or a whole area (`staff`) */
  action?: string;
  type?: string;
  /** Only with `type` */
  id?: string;
  /** UK days, `yyyy-mm-dd`, inclusive */
  from?: string;
  to?: string;
}

export type AuditActorKind = "staff" | "customer" | "system" | "closed" | "deleted";

/** One audit row as the viewer shows it: no hashes, no IP hash, no customer name or email */
export interface AuditRow {
  id: number;
  createdAt: Date;
  actor: { kind: AuditActorKind; userId: string | null; label: string };
  roleLabel: string | null;
  action: string;
  description: string;
  entityType: string;
  entityId: string;
  /** Field names and non-personal values only, as audit_log holds them */
  changes: Record<string, JsonValue> | null;
  reason: string | null;
  requestId: string | null;
}

/** A page of the log, newest first; `newer` is the `after` cursor, `older` the `before` one */
export interface AuditPage {
  rows: AuditRow[];
  newer: number | null;
  older: number | null;
}

/** A person for the filter: a staff member from the picker, or the chip's label */
export interface AuditPerson {
  userId: string;
  kind: AuditActorKind;
  label: string;
  deactivated: boolean;
}

export interface AuditLastCheck {
  at: Date;
  byLabel: string;
  ok: boolean;
}

/** What Verify chain found (6.8c, decision 8); `anchorDay` is `yyyy-mm-dd` from the anchor's key */
export type VerifyOutcome =
  | { ok: true; rows: number; anchors: number; otherChains: number; checkedAt: Date }
  | {
      ok: false;
      kind: "chain";
      rowId: number;
      reason: "bad_genesis" | "broken_link" | "unknown_key_version" | "hash_mismatch";
      checkedAt: Date;
    }
  | {
      ok: false;
      kind: "anchor";
      anchorDay: string | null;
      reason: "anchor_unreadable" | "anchor_row_missing" | "anchor_hash_mismatch";
      checkedAt: Date;
    };

/** The audit page's URL: the filters plus at most one paging cursor */
export type AuditSearch = AuditFilters & { before?: number; after?: number };

/** The audit page's server calls, passed in by the route so the components import no server module */
export interface AuditActions {
  findPerson: (
    email: string,
  ) => Promise<{ userId: string } | { error: "not_found" | "rate_limited" }>;
  verify: () => Promise<VerifyOutcome>;
}
