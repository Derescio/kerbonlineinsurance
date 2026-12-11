import { randomInt } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import {
  ALL_CHIPS,
  chipsFor,
  claimablePolicy,
  fromIncidentAt,
  incidentDayBounds,
  incidentTypesFor,
  thirdPartyChip,
  toIncidentAt,
  type ChipKey,
  type ClaimProduct,
  type IncidentType,
} from "#/features/claims/incident";
import {
  detailsDraftSchema,
  detailsSubmitSchema,
  incidentStepSchema,
} from "#/features/claims/schema";
import { todayIso } from "#/features/quote/schemas/dates";
import { CHECK_FIELDS, rejected } from "#/lib/validation";
import { audit } from "#/server/audit/audit";
import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { authUrls } from "#/server/auth/origins";
import {
  claimEvents,
  claimThirdParties,
  claims,
  customers,
  files,
  policies,
  users,
} from "#/server/db/schema";
import { incidentTypes } from "#/server/db/schema/values";
import { withSavepoint, type Tx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { queueEmail } from "#/server/jobs/email";

import { defineWrite } from "./define";
import { claimPagePath, notify } from "./notification-rows";
import { claimPolicyLine } from "./summaries";

// A customer's draft claims (6.4): start one, save step 1 and step 2, delete it. Each write is the
// signed-in customer's own (decision 8), idempotent and version-checked. A draft is the customer's
// unfinished form, so nothing here writes audit, claim_events, an email or a product event
// (decision 11): those come at submit (6.5).

export const CANT_CLAIM_ONLINE = "You can't claim on this policy online. Call us to make a claim.";
export const STALE_CLAIM = "This claim was changed in another tab. Reload to see the latest.";
const DAY_OUT_OF_COVER = "Choose a day while you were covered, and not in the future";

const claimReference = z.string().regex(/^KRB-C-[0-9]{5}$/);

const REFERENCE_TRIES = 5;
const UNIQUE_VIOLATION = "23505";

/** KRB-C-00000 to KRB-C-89999: below the seed's 9 range */
const drawClaimReference = () => `KRB-C-${String(randomInt(0, 90_000)).padStart(5, "0")}`;

function clashOn(error: unknown, constraint: string): boolean {
  const pg = ((error as { cause?: unknown }).cause ?? error) as {
    code?: string;
    constraint?: string;
  };
  return pg.code === UNIQUE_VIOLATION && pg.constraint === constraint;
}

function customerOf(actor: Actor): string {
  if (!actor.customerId) throw new AuthzError("NOT_FOUND");
  return actor.customerId;
}

/** The customer's own draft with its policy, locked for this write; anything else is not found */
async function lockMyDraft(tx: Tx, actor: Actor, reference: string) {
  const customerId = customerOf(actor);
  const [row] = await tx
    .select({
      id: claims.id,
      version: claims.version,
      product: policies.product,
      startsOn: policies.startsOn,
      endsOn: policies.endsOn,
    })
    .from(claims)
    .innerJoin(policies, eq(policies.id, claims.policyId))
    .where(
      and(
        eq(claims.reference, reference),
        eq(claims.customerId, customerId),
        eq(claims.status, "draft"),
      ),
    )
    .for("update", { of: claims });
  if (!row) throw new AuthzError("NOT_FOUND");
  return { ...row, product: row.product as ClaimProduct };
}

/** Every chip false except the ones this product's claim sets */
function chipColumns(product: ClaimProduct, chips: Partial<Record<ChipKey, boolean>>) {
  const own = new Set(chipsFor(product));
  return Object.fromEntries(
    ALL_CHIPS.map((chip) => [chip, own.has(chip) && !!chips[chip]]),
  ) as Record<ChipKey, boolean>;
}

const bump = (version: number) => ({ version: version + 1, updatedAt: sql`now()` });

export const startMyClaim = defineWrite(
  incidentStepSchema,
  { idempotent: { action: "claim.start" } },
  async (actor, { policyReference, incidentType }, tx) => {
    const customerId = customerOf(actor);
    // Locking the policy makes two starts at once take turns, so the second finds the first's draft
    const [policy] = await tx
      .select()
      .from(policies)
      .where(and(eq(policies.reference, policyReference), eq(policies.customerId, customerId)))
      .for("update");
    if (!policy) throw new AuthzError("NOT_FOUND");
    const product = policy.product as ClaimProduct;
    if (!claimablePolicy(policy, todayIso(new Date()))) return rejected(CANT_CLAIM_ONLINE);
    if (!incidentTypesFor(product).includes(incidentType)) return rejected(CHECK_FIELDS);

    const existing = await openDraft(tx, policy.id);
    if (existing) return { reference: existing, resumed: true };

    for (let attempt = 1; ; attempt++) {
      try {
        const reference = await withSavepoint(tx, async (sp) => {
          const [row] = await sp
            .insert(claims)
            .values({
              reference: drawClaimReference(),
              policyId: policy.id,
              customerId,
              status: "draft",
              incidentType,
            })
            .returning({ reference: claims.reference });
          return row!.reference;
        });
        return { reference, resumed: false };
      } catch (error) {
        if (clashOn(error, "claims_one_draft_per_policy")) {
          const draft = await openDraft(tx, policy.id);
          if (draft) return { reference: draft, resumed: true };
        }
        if (attempt < REFERENCE_TRIES && clashOn(error, "claims_reference_unique")) continue;
        throw error;
      }
    }
  },
);

async function openDraft(tx: Tx, policyId: string): Promise<string | null> {
  const [row] = await tx
    .select({ reference: claims.reference })
    .from(claims)
    .where(and(eq(claims.policyId, policyId), eq(claims.status, "draft")));
  return row?.reference ?? null;
}

const versioned = { reference: claimReference, version: z.number().int().min(1) };

export const saveMyClaimIncident = defineWrite(
  z.object({ ...versioned, incidentType: z.enum(incidentTypes) }),
  { idempotent: { action: "claim.save_incident" } },
  async (actor, { reference, version, incidentType }, tx) => {
    const draft = await lockMyDraft(tx, actor, reference);
    if (draft.version !== version) return rejected(STALE_CLAIM);
    if (!incidentTypesFor(draft.product).includes(incidentType)) return rejected(CHECK_FIELDS);
    // Only the product's own chips are ever set, so a type change has none to clear
    await tx
      .update(claims)
      .set({ incidentType, ...bump(version) })
      .where(eq(claims.id, draft.id));
    return { version: version + 1 };
  },
);

const detailsInput = z.discriminatedUnion("mode", [
  detailsDraftSchema.extend({ ...versioned, mode: z.literal("draft") }),
  detailsSubmitSchema.extend({ ...versioned, mode: z.literal("submit") }),
]);

const blankToNull = (value: string | null | undefined) => (value ? value : null);

export const saveMyClaimDetails = defineWrite(
  detailsInput,
  { idempotent: { action: "claim.save_details" } },
  async (actor, input, tx) => {
    const draft = await lockMyDraft(tx, actor, input.reference);
    if (draft.version !== input.version) return rejected(STALE_CLAIM);

    if (input.day) {
      const { min, max } = incidentDayBounds({ ...draft, today: todayIso(new Date()) });
      if (input.day < min || input.day > max) {
        return rejected(CHECK_FIELDS, { day: DAY_OUT_OF_COVER });
      }
      if (input.time && toIncidentAt(input.day, input.time) > new Date()) {
        return rejected(CHECK_FIELDS, { time: "Choose a time that has already passed" });
      }
    }
    const own = new Set(chipsFor(draft.product));
    const foreign = Object.entries(input.chips).some(
      ([chip, on]) => on && !own.has(chip as ChipKey),
    );
    if (foreign) return rejected(CHECK_FIELDS);

    const chips = chipColumns(draft.product, input.chips);
    const withParties = chips[thirdPartyChip(draft.product)];
    await tx
      .update(claims)
      .set({
        incidentAt: input.day ? toIncidentAt(input.day, input.time ?? null) : null,
        incidentLocation: blankToNull(input.location),
        description: blankToNull(input.description),
        ...chips,
        policeAttended: input.policeAttended,
        policeReference: input.policeAttended ? blankToNull(input.policeReference) : null,
        ...bump(input.version),
      })
      .where(eq(claims.id, draft.id));

    await tx.delete(claimThirdParties).where(eq(claimThirdParties.claimId, draft.id));
    if (withParties && input.thirdParties.length > 0) {
      await tx.insert(claimThirdParties).values(
        input.thirdParties.map((party) => ({
          claimId: draft.id,
          name: blankToNull(party.name),
          // Home's other people have no car
          registration: draft.product === "car" ? blankToNull(party.registration) : null,
          insurerName: blankToNull(party.insurerName),
          policyNumber: blankToNull(party.policyNumber),
          phone: blankToNull(party.phone),
        })),
      );
    }
    return { version: input.version + 1 };
  },
);

export const deleteMyClaimDraft = defineWrite(
  z.object({ reference: claimReference }),
  { idempotent: { action: "claim.delete_draft" } },
  async (actor, { reference }, tx) => {
    const draft = await lockMyDraft(tx, actor, reference);
    // A file must keep its claim unless it's deleted (files_parent_check): the daily cleanup
    // removes the objects of deleted rows
    await tx.update(files).set({ status: "deleted" }).where(eq(files.claimId, draft.id));
    await tx.delete(claims).where(eq(claims.id, draft.id));
    return { deleted: true as const };
  },
);

// --- Submit (6.5) ---

export const SUBMIT_PENDING_FILES =
  "Wait for your uploads to finish, or remove the ones that didn't.";
export const SUBMIT_NO_DECLARATION = "Tick the declaration to submit your claim.";
/** By the step still missing something; a table, as data modules export only reads and writes */
export const SUBMIT_MISSING = {
  Incident: "Some details are missing. Check Incident.",
  Details: "Some details are missing. Check Details.",
} as const;

const claimsUrl = () => `${authUrls(getAuthEnv()).baseURL}/account/claims`;

/** Which step a draft still needs before it can be sent, or null when it's complete */
function missingStep(
  claim: typeof claims.$inferSelect,
  policy: { product: ClaimProduct; startsOn: string; endsOn: string },
  today: string,
): "Incident" | "Details" | null {
  if (!incidentTypesFor(policy.product).includes(claim.incidentType as IncidentType)) {
    return "Incident";
  }
  // The day bounds below keep it to today at the latest; the moment can be ahead, since a blank
  // time is stored as 12:00 (6.4, decision 7)
  if (!claim.incidentAt) return "Details";
  // Step 2's own rules again, on what's stored: a row can be written by more than the steps
  const { day } = fromIncidentAt(claim.incidentAt);
  const stored = detailsSubmitSchema.safeParse({
    day,
    // The time's quarter-hour rule is the form's; a stored moment needn't follow it (the seed's)
    time: null,
    location: claim.incidentLocation ?? undefined,
    description: claim.description ?? undefined,
    chips: Object.fromEntries(ALL_CHIPS.map((chip) => [chip, claim[chip]])),
    policeAttended: claim.policeAttended,
    policeReference: claim.policeReference,
    thirdParties: [],
  });
  if (!stored.success) return "Details";
  const { min, max } = incidentDayBounds({ ...policy, today });
  if (day < min || day > max) return "Details";
  const own = new Set(chipsFor(policy.product));
  if (ALL_CHIPS.some((chip) => claim[chip] && !own.has(chip))) return "Details";
  return null;
}

/**
 * Sends the draft (decision 7): status, the first event, the audit row and the email commit
 * together. The email job's id comes back so the server function can run it after the commit.
 */
export const submitMyClaim = defineWrite(
  z.object({ ...versioned, declarationAccepted: z.boolean() }),
  { idempotent: { action: "claim.submit" } },
  async (actor, { reference, version, declarationAccepted }, tx) => {
    const customerId = customerOf(actor);
    if (!declarationAccepted) return rejected(SUBMIT_NO_DECLARATION);

    const [claim] = await tx
      .select()
      .from(claims)
      .where(and(eq(claims.reference, reference), eq(claims.customerId, customerId)))
      .for("update");
    if (!claim) throw new AuthzError("NOT_FOUND");
    // A second tab, or a second press with a new key, lands on the same confirmation
    if (claim.status !== "draft") {
      return { reference, alreadySubmitted: true, emailJob: null };
    }
    if (claim.version !== version) return rejected(STALE_CLAIM);

    const [policy] = await tx
      .select()
      .from(policies)
      .where(and(eq(policies.id, claim.policyId), eq(policies.customerId, customerId)))
      .for("update");
    const today = todayIso(new Date());
    if (!policy || !claimablePolicy(policy, today)) return rejected(CANT_CLAIM_ONLINE);
    const product = policy.product as ClaimProduct;

    const missing = missingStep(claim, { ...policy, product }, today);
    if (missing) return rejected(SUBMIT_MISSING[missing]);

    const [pending] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(files)
      .where(and(eq(files.claimId, claim.id), eq(files.status, "pending")));
    if (pending!.count > 0) return rejected(SUBMIT_PENDING_FILES);

    await tx
      .update(claims)
      .set({
        status: "received",
        declarationAcceptedAt: sql`now()`,
        submittedAt: sql`now()`,
        ...bump(version),
      })
      .where(eq(claims.id, claim.id));
    await tx.insert(claimEvents).values({
      claimId: claim.id,
      type: "submitted",
      visibility: "customer",
      fromStatus: "draft",
      toStatus: "received",
      actorUserId: actor.userId,
    });
    await audit(tx, {
      actor,
      action: "claim.submitted",
      entityId: claim.id,
      changes: { status: { from: "draft", to: "received" } },
    });
    // The bell's first entry for a real claim (6.6, decision 15)
    await notify(tx, {
      userId: actor.userId,
      type: "claim.received",
      title: "We’ve received your claim",
      body: `Claim ${reference} was submitted.`,
      linkPath: claimPagePath(reference),
    });

    const [person] = await tx
      .select({ email: users.email, firstName: customers.firstName })
      .from(customers)
      .innerJoin(users, eq(users.id, customers.userId))
      .where(eq(customers.id, customerId));
    const emailJob = await queueEmail(tx, {
      to: person!.email,
      template: "claim_received",
      params: {
        name: person!.firstName,
        reference,
        // In this transaction: a second connection could starve the pool (5) under load
        policyLine: await claimPolicyLine(tx, policy),
        url: claimsUrl(),
      },
      idempotencyKey: `claim-received:${claim.id}`,
    });
    return { reference, alreadySubmitted: false, emailJob };
  },
);
