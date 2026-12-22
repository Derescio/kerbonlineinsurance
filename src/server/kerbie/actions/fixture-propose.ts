import type { KerbieActionTool } from "#/features/kerbie/display";
import { policyChangeSchema } from "#/features/policy-changes/schema";
import type { PolicyDetail } from "#/server/data/policies";
import type { StoredCarPolicy } from "#/server/data/policy-change-rows";

import type { ToolOutput } from "../tools";
import { TITLES, described, outputFor, type Proposed } from "./propose";
import { actionInputs, buildRequest, fieldErrorsFrom, type AnyActionInput } from "./requests";

// The eval's action tools (7.5, decision 20): the real input schemas, request builders, rules and
// outputs, on the fixture account instead of the database, so a run measures the model's tool use
// and costs no database. A valid request gets a priced card with a fixed price line.

export const FIXTURE_OCCUPATIONS = [
  { key: "nurse", label: "Nurse" },
  { key: "teacher", label: "Teacher" },
  { key: "software_engineer", label: "Software engineer" },
  { key: "plumber", label: "Plumber" },
];

export const FIXTURE_PRICE_LINE = "Your price goes up by £3.20 a month";

function storedFrom(policy: PolicyDetail): StoredCarPolicy {
  return {
    policy: {
      id: policy.id,
      reference: policy.reference,
      coverLevel: policy.coverLevel,
      voluntaryExcessPence: policy.voluntaryExcessPence,
    },
    driverNames: new Map(policy.drivers.map((d) => [d.id, `${d.firstName} ${d.lastName}`])),
    driverRelationships: new Map(
      policy.drivers.filter((d) => !d.isMain).map((d) => [d.id, d.relationship]),
    ),
    addons: policy.addons.map((a) => a.addon),
    vehicle: { make: policy.car?.make ?? "", model: policy.car?.model ?? "" },
  } as unknown as StoredCarPolicy;
}

function proposedFor(
  tool: KerbieActionTool,
  raw: unknown,
  policies: readonly PolicyDetail[],
  today: string,
): Proposed {
  const parsed = actionInputs[tool].safeParse(raw);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "input");
    return { kind: "fields", fields: { [field]: `${field}: check it. Ask the customer for it.` } };
  }
  const input = parsed.data as AnyActionInput;
  const cars = policies.filter((p) => p.product === "car" && p.status === "active");
  const asked = input.policyNumber?.trim().toUpperCase();
  const policy = asked
    ? cars.find((p) => p.reference === asked)
    : cars.length === 1
      ? cars[0]
      : null;
  if (!policy) {
    if (asked && policies.some((p) => p.reference === asked && p.product !== "car")) {
      return {
        kind: "refused",
        message: "Kerbie can only change car policies. Point to the policy page.",
      };
    }
    const list = cars.map((p) => p.reference).join(", ");
    return {
      kind: "fields",
      fields: { policyNumber: `Their car policies are ${list}. Ask which one.` },
    };
  }
  const stored = storedFrom(policy);
  const built = buildRequest(tool, input, stored, {
    occupations: FIXTURE_OCCUPATIONS,
    offeredAddons: ["breakdown_uk", "motor_legal"],
  });
  if ("fields" in built) return { kind: "fields", fields: built.fields };
  if ("refused" in built) return { kind: "refused", message: built.refused };
  const checked = policyChangeSchema(today).safeParse(built.change);
  if (!checked.success) return { kind: "fields", fields: fieldErrorsFrom(checked.error) };
  const { lines, summary } = described(checked.data, stored, FIXTURE_OCCUPATIONS);
  return {
    kind: "card",
    summary,
    needsReview: false,
    card: {
      kind: "action",
      actionId: "00000000-0000-4000-8000-000000000075",
      tool,
      state: "waiting",
      title: TITLES[tool],
      lines,
      policyLine: `Car policy ${policy.reference} · ${policy.car?.make} ${policy.car?.model}`,
      reference: policy.reference,
      priceLine: FIXTURE_PRICE_LINE,
      amountPence: null,
    },
  };
}

/** A proposal on the fixture account; failed attempts are counted per tool in `counts` */
export function fixturePropose(
  policies: readonly PolicyDetail[],
  today: string,
  counts: Map<string, number> = new Map(),
) {
  return (tool: KerbieActionTool, input: unknown): Promise<ToolOutput> =>
    outputFor(proposedFor(tool, input, policies, today), {
      count: async () => {
        const next = (counts.get(tool) ?? 0) + 1;
        counts.set(tool, next);
        return next;
      },
      clear: async () => {
        counts.delete(tool);
      },
    });
}
