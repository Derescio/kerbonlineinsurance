import type { ClaimProduct, IncidentType } from "#/features/claims/incident";
import type { StaffMove } from "#/features/claims/status";
import type { SubmittedStatus } from "#/features/claims/status-labels";
import type { ClaimDetailsView, SettlementView } from "#/server/data/claims";
import type { WriteResult } from "#/lib/validation";
import type { ClaimDeclineReason } from "#/server/db/schema/values";

// What the staff claims console receives (6.10). Types and copy only, so the UI imports no server
// module.

/** A product's name on the staff pages; dev's seeded business claims show as themselves */
export function productName(product: string): string {
  return product === "car"
    ? "Car"
    : product === "home"
      ? "Home"
      : product.charAt(0).toUpperCase() + product.slice(1);
}

/** A state-changing write made from a stale page (decision 22) */
export const CLAIM_CHANGED = "This claim changed while you were looking. Reload to see it.";

/** Acting on an unassigned claim (decision 10) */
export const ASSIGN_FIRST = "Assign it to yourself first.";

/** `unassigned`, `mine`, `all`, or a staff code (`H-004`, admins only) */
export type ClaimOwner = string;

export const CLAIM_STATUS_FILTERS = [
  "open",
  "received",
  "assessing",
  "approved",
  "declined",
  "settled",
] as const;
export type ClaimStatusFilter = (typeof CLAIM_STATUS_FILTERS)[number];

/** Where the next page starts: `submitted_at` to the millisecond, and the id */
export interface ClaimCursor {
  at: string;
  id: string;
}

export interface StaffPerson {
  name: string;
  code: string;
}

export interface StaffClaimRow {
  id: string;
  reference: string;
  product: ClaimProduct;
  incidentType: IncidentType;
  /** "KR24 BXL · Volkswagen Golf" */
  policyLine: string;
  customerName: string;
  status: SubmittedStatus;
  handler: StaffPerson | null;
  submittedAt: Date;
  /** A customer message staff haven't read */
  newMessage: boolean;
  /** A file the customer added since staff last touched the claim */
  newFiles: boolean;
}

export interface StaffClaimPage {
  rows: StaffClaimRow[];
  next: ClaimCursor | null;
}

/** Open claims only, never the staff member's own */
export interface StaffClaimCounts {
  unassigned: number;
  mine: number;
}

export type TimelineBy = StaffPerson | "customer" | "system";

export type TimelineItem =
  | {
      kind: "event";
      id: string;
      type: string;
      visibility: "customer" | "internal";
      fromStatus: string | null;
      toStatus: string | null;
      note: string | null;
      reason: ClaimDeclineReason | null;
      by: TimelineBy;
      at: Date;
    }
  | {
      kind: "message";
      id: string;
      from: "customer" | "staff";
      /** A staff sender; null for the customer, or a staff account that's gone */
      by: StaffPerson | null;
      body: string;
      at: Date;
    };

export interface StaffClaimFile {
  id: string;
  kind: "claim_photo" | "claim_document";
  mime: string;
  thumbUrl: string | null;
  /** The London day it was added after submit, or null for files sent with the claim */
  addedOn: string | null;
}

export interface StaffSettlement extends SettlementView {
  recordedBy: StaffPerson | null;
  recordedAt: Date;
}

export interface StaffClaimView {
  id: string;
  reference: string;
  version: number;
  status: SubmittedStatus;
  product: ClaimProduct;
  submittedAt: Date;
  handler: (StaffPerson & { userId: string }) | null;
  /** The claim is assigned to the person looking */
  isMine: boolean;
  /** The holder is deactivated (decision 12's reopen rule) */
  handlerDeactivated: boolean;
  customer: { name: string; firstName: string; email: string; mobile: string | null };
  policy: {
    reference: string;
    coverLevel: string;
    policyLine: string;
    startsOn: string;
    endsOn: string;
    compulsoryExcessPence: number;
    voluntaryExcessPence: number;
  };
  details: ClaimDetailsView;
  files: StaffClaimFile[];
  settlement: StaffSettlement | null;
  /** Newest first */
  timeline: TimelineItem[];
  moves: StaffMove[];
}

export interface AssignableHandler extends StaffPerson {
  userId: string;
  openClaims: number;
}

/** What a state-changing write answers */
export interface ClaimWriteData {
  claimId: string;
  status: SubmittedStatus;
  version: number;
}

export type MoveInput =
  | { claimId: string; version: number; move: "approve" }
  | {
      claimId: string;
      version: number;
      move: "decline";
      reason: ClaimDeclineReason;
      explanation: string;
    }
  | { claimId: string; version: number; move: "reopen"; note: string };

export interface SettlementInput {
  claimId: string;
  version: number;
  approvedPence: number;
  excessPence: number;
  payeeName: string;
  accountLast4: string;
  expectedOn: string;
}

/** The claims pages' server calls, passed in by the routes so the components import no server module */
export interface ClaimActions {
  loadMore: (
    owner: ClaimOwner,
    status: ClaimStatusFilter,
    after: ClaimCursor,
  ) => Promise<StaffClaimPage>;
  assign: (
    input: { claimId: string; version: number },
    key: string,
  ) => Promise<WriteResult<ClaimWriteData>>;
  reassign: (
    input: { claimId: string; version: number; toUserId: string | null },
    key: string,
  ) => Promise<WriteResult<ClaimWriteData>>;
  move: (input: MoveInput, key: string) => Promise<WriteResult<ClaimWriteData>>;
  saveSettlement: (input: SettlementInput, key: string) => Promise<WriteResult<ClaimWriteData>>;
  markPaid: (
    input: { claimId: string; version: number },
    key: string,
  ) => Promise<WriteResult<ClaimWriteData>>;
  reply: (
    input: { claimId: string; body: string },
    key: string,
  ) => Promise<WriteResult<{ messageId: string }>>;
  note: (
    input: { claimId: string; note: string },
    key: string,
  ) => Promise<WriteResult<{ eventId: number }>>;
  fileUrl: (fileId: string) => Promise<{ url: string }>;
  handlers: () => Promise<AssignableHandler[]>;
}
