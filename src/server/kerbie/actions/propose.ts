import { z } from "zod";

import type { ActionCard, KerbieActionTool } from "#/features/kerbie/display";
import { longDay } from "#/features/account/overview-model";
import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import { ENTER_POSTCODE, policyChangeSchema } from "#/features/policy-changes/schema";
import { addonCopy } from "#/features/quote/cover";
import { todayIso } from "#/features/quote/schemas/dates";
import {
  licenceOptions,
  overnightOptions,
  relationshipOptions,
} from "#/features/quote/schemas/driver-steps";
import type { Actor } from "#/server/auth/actor";
import { RateLimitError } from "#/server/auth/errors";
import {
  insertKerbieAction,
  myActiveCarPolicies,
  myPolicyByReference,
} from "#/server/data/kerbie-action-rows";
import { loadPolicyForChange, type StoredCarPolicy } from "#/server/data/policy-change-rows";
import { POLICY_CHANGE_PRICE_RULE } from "#/server/data/rate-limit-rules";
import { getActiveOccupations, getRatingTables } from "#/server/data/reference";
import { clearAttempts, countAttempt, limit, rateLimitSubject } from "#/server/db/rate-limit";
import type { Tx } from "#/server/db/tx";
import { defineWrite } from "#/server/data/define";
import { offeredAddons } from "#/server/policy-changes/price";
import { priceChangeIn } from "#/server/policy-changes/writes";
import { checkPostcodeExists, type PostcodeCheckDeps } from "#/server/quote/postcode";

import { KERBIE_ACTION_ATTEMPTS } from "../config";
import { TOOL_UNAVAILABLE, type ToolOutput } from "../tools";
import {
  actionInputs,
  buildRequest,
  fieldErrorsFrom,
  type ActionInput,
  type AnyActionInput,
  type FieldErrors,
} from "./requests";

// An action tool's server side (7.5, decisions 2 to 8): check what the customer said with the
// dialogs' rules, price it with the 6.3 engine, and write the proposal beside the priced change in
// one transaction. The policy itself is untouched until the customer taps Confirm.

export interface ProposeDeps {
  now?: Date;
  /** Tests: postcodes.io's answer */
  postcode?: PostcodeCheckDeps;
  occupations?: () => Promise<readonly { key: string; label: string }[]>;
}

export const TITLES: Record<KerbieActionTool, string> = {
  addDriver: "Add a named driver",
  changeAddons: "Change your add-ons",
  changeAddress: "Change your address",
  removeDriver: "Remove a named driver",
};

const label = (options: readonly { value: string; label: string }[], value: string) =>
  options.find((o) => o.value === value)?.label ?? value;

/** What the card lists and the one line the model gets, both code's (decisions 5 and 9) */
export function described(
  change: PolicyChangeRequest,
  stored: StoredCarPolicy,
  occupations: readonly { key: string; label: string }[],
): { lines: string[]; summary: string } {
  const reference = stored.policy.reference;
  switch (change.kind) {
    case "driver_added": {
      const d = change.driver;
      const name = `${d.firstName} ${d.lastName}`;
      const job = occupations.find((o) => o.key === d.occupation)?.label;
      return {
        lines: [
          name,
          `Born ${longDay(d.dateOfBirth)}`,
          label(relationshipOptions, d.relationship),
          `${label(licenceOptions, d.licenceType)} licence since ${d.licenceDate.slice(0, 4)}`,
          ...(job ? [job] : []),
        ],
        summary: `Add ${name} as a named driver to ${reference}`,
      };
    }
    case "driver_removed": {
      const name = stored.driverNames.get(change.driverId) ?? "the driver";
      return { lines: [name], summary: `Remove ${name} from ${reference}` };
    }
    case "address": {
      const lines = [change.addressLine1, change.addressLine2, change.town, change.postcode].filter(
        (line): line is string => Boolean(line),
      );
      return {
        lines: [
          lines.join(", "),
          `Parked overnight: ${label(overnightOptions, change.overnightLocation).toLowerCase()}`,
        ],
        summary: `Change the address on ${reference} to ${lines.join(", ")}`,
      };
    }
    case "cover": {
      const added = change.addons.filter((a) => !stored.addons.includes(a));
      const removed = stored.addons.filter((a) => !change.addons.includes(a));
      const lines = [
        ...added.map((a) => `Add ${addonCopy(a).label.toLowerCase()}`),
        ...removed.map((a) => `Remove ${addonCopy(a).label.toLowerCase()}`),
      ];
      return { lines, summary: `${lines.join(" and ")} on ${reference}` };
    }
    default:
      throw new Error(`kerbie: ${change.kind} isn't an action`);
  }
}

export type Proposed =
  | { kind: "fields"; fields: FieldErrors }
  | { kind: "refused"; message: string }
  | { kind: "unchanged" }
  | { kind: "card"; card: ActionCard; summary: string; needsReview: boolean };

const refused = (message: string): Proposed => ({ kind: "refused", message });

/** Decision 2: the policy number given, or the customer's one active car policy */
async function whichPolicy(
  tx: Tx,
  customerId: string,
  policyNumber: string | undefined,
  today: string,
): Promise<{ id: string; reference: string } | Proposed> {
  const cars = await myActiveCarPolicies(tx, customerId, today);
  const list = cars.map((c) => c.reference).join(", ");
  const ask: Proposed = cars.length
    ? { kind: "fields", fields: { policyNumber: `Their car policies are ${list}. Ask which one.` } }
    : refused("They have no active car policy. Point to the account page.");
  if (!policyNumber) {
    // One policy in force today; or, before any has started, the one bought (a renewal waiting
    // for its day isn't a second policy to ask about)
    const inForce = cars.filter((c) => c.startsOn <= today);
    const candidates = inForce.length ? inForce : cars;
    return candidates.length === 1 ? candidates[0]! : ask;
  }
  const wanted = policyNumber.trim().toUpperCase();
  const car = cars.find((c) => c.reference === wanted);
  if (car) return car;
  const other = await myPolicyByReference(tx, wanted, customerId);
  if (other && other.product !== "car") {
    return refused("Kerbie can only change car policies. Point to the policy page.");
  }
  return ask;
}

async function propose(
  actor: Actor & { customerId: string },
  tool: KerbieActionTool,
  input: AnyActionInput,
  today: string,
  occupations: readonly { key: string; label: string }[],
): Promise<Proposed> {
  // A write with no input of its own: its transaction holds the priced change and the proposal
  const write = defineWrite<null, Proposed>(z.null(), {}, async (_actor, _none, tx) => {
    const policy = await whichPolicy(tx, actor.customerId, input.policyNumber, today);
    if ("kind" in policy) return policy;
    const stored = await loadPolicyForChange(tx, policy.id);
    if (!stored || stored.product !== "car") {
      return refused("Kerbie can only change car policies. Point to the policy page.");
    }
    const offered =
      tool === "changeAddons"
        ? offeredAddons(stored, await getRatingTables(tx, stored.ratingVersionId), today).map(
            (a) => a.addon,
          )
        : [];
    const built = buildRequest(tool, input, stored, { occupations, offeredAddons: offered });
    if ("fields" in built) return { kind: "fields", fields: built.fields };
    if ("refused" in built) return refused(built.refused);
    const parsed = policyChangeSchema(today).safeParse(built.change);
    if (!parsed.success) return { kind: "fields", fields: fieldErrorsFrom(parsed.error) };
    const change = parsed.data;

    const priced = await priceChangeIn(tx, actor, { reference: policy.reference, change }, today);
    if (priced.status === "refused") return refused(priced.message);
    if (priced.status === "unchanged") return { kind: "unchanged" };

    const { lines, summary } = described(change, stored, occupations);
    const vehicle = `${stored.vehicle.make} ${stored.vehicle.model}`;
    const base = {
      customerId: actor.customerId,
      userId: actor.userId,
      policyId: stored.policy.id,
      tool,
      kind: change.kind,
    };
    const card = {
      kind: "action" as const,
      tool,
      title: TITLES[tool],
      lines,
      policyLine: `Car policy ${policy.reference} · ${vehicle}`,
      reference: policy.reference,
    };
    if (priced.status === "review") {
      const actionId = await insertKerbieAction(tx, { ...base, request: change });
      return {
        kind: "card",
        card: { ...card, actionId, state: "review", priceLine: null, amountPence: null },
        summary,
        needsReview: true,
      };
    }
    const actionId = await insertKerbieAction(tx, { ...base, changeId: priced.changeId });
    const pay = priced.settlement === "charge";
    return {
      kind: "card",
      card: {
        ...card,
        actionId,
        state: pay ? "needs_payment" : "waiting",
        priceLine: priced.priceLine,
        amountPence: pay ? priced.amountPence : null,
      },
      summary,
      needsReview: false,
    };
  });
  const result = await write(actor, { input: null }, { headers: new Headers() });
  if (!result.ok) throw new Error(`kerbie: propose failed: ${result.error.code}`);
  return result.data;
}

const fieldsOutput = (fields: FieldErrors, attemptsLeft: number): ToolOutput => ({
  model: { error: "check_details", fields, attemptsLeft },
  display: null,
});

const TOO_MANY: ToolOutput = {
  model: {
    error: "too_many_attempts",
    next: "Say you can't make this change in the chat and offer the policy page or contact us.",
  },
  display: null,
};

/** Kerbie's action tool for the signed-in customer: a confirm card, or what to ask or say instead */
export async function proposeKerbieAction(
  actor: Actor,
  tool: KerbieActionTool,
  raw: unknown,
  ctx: { headers: Headers },
  deps: ProposeDeps = {},
): Promise<ToolOutput> {
  if (!actor.customerId) {
    return {
      model: {
        error: "refused",
        message: "There's no policy on this account.",
        next: "Point to the account page.",
      },
      display: null,
    };
  }
  const me = { ...actor, customerId: actor.customerId };
  const today = todayIso(deps.now ?? new Date());
  const attempts = `kerbie.action_fail:${me.customerId}:${tool}`;

  let outcome: Proposed;
  const parsed = actionInputs[tool].safeParse(raw);
  if (!parsed.success) {
    const fields: FieldErrors = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "input");
      fields[field] ??= `${field}: ${issue.message}. Ask the customer for it.`;
    }
    outcome = { kind: "fields", fields };
  } else {
    try {
      await limit(
        `policy.change_price:${await rateLimitSubject(actor, ctx.headers)}`,
        POLICY_CHANGE_PRICE_RULE,
      );
    } catch (error) {
      if (error instanceof RateLimitError) return { model: TOOL_UNAVAILABLE, display: null };
      throw error;
    }
    const input = parsed.data as AnyActionInput;
    const postcode =
      tool === "changeAddress"
        ? await checkPostcodeExists(
            (input as ActionInput<"changeAddress">).postcode,
            ctx.headers,
            deps.postcode,
          )
        : "found";
    if (postcode === "unavailable") return { model: TOOL_UNAVAILABLE, display: null };
    if (postcode === "not_found") {
      outcome = {
        kind: "fields",
        fields: { postcode: `${ENTER_POSTCODE} Ask the customer for it.` },
      };
    } else {
      const occupations =
        tool === "addDriver" ? await (deps.occupations ?? getActiveOccupations)() : [];
      outcome = await propose(me, tool, input, today, occupations);
    }
  }

  return outputFor(outcome, {
    count: () => countAttempt(attempts, KERBIE_ACTION_ATTEMPTS.windowSeconds),
    clear: () => clearAttempts(attempts),
  });
}

/** What the model and the panel get for an outcome; the eval's fixture counts attempts in memory */
export async function outputFor(
  outcome: Proposed,
  attempts: { count: () => Promise<number>; clear: () => Promise<void> },
): Promise<ToolOutput> {
  switch (outcome.kind) {
    case "fields": {
      const count = await attempts.count();
      if (count >= KERBIE_ACTION_ATTEMPTS.max) return TOO_MANY;
      return fieldsOutput(
        outcome.fields,
        Math.max(1, Math.floor(KERBIE_ACTION_ATTEMPTS.max - count)),
      );
    }
    case "refused":
      return {
        model: {
          error: "refused",
          message: outcome.message,
          next: "Explain briefly and offer the policy page or contact us.",
        },
        display: null,
      };
    case "unchanged":
      return {
        model: { error: "unchanged", next: "Say that's already how the policy is." },
        display: null,
      };
    case "card":
      await attempts.clear();
      return {
        model: outcome.needsReview
          ? { proposed: true, needsReview: true, summary: outcome.summary }
          : { proposed: true, summary: outcome.summary, priceLine: outcome.card.priceLine },
        display: outcome.card,
      };
  }
}
