import { z } from "zod";

import { addonCopy } from "#/features/quote/cover";
import { STATUS_OCCUPATIONS, isJobStatus, statusOptions } from "#/features/quote/occupation";
import { errors as driverErrors, relationshipOptions } from "#/features/quote/schemas/driver-steps";
import type { StoredCarPolicy } from "#/server/data/policy-change-rows";
import {
  overnightLocations,
  type EmploymentStatus,
  type KerbieActionTool,
} from "#/server/db/schema/values";

// What Kerbie's action tools take, and how what the customer said becomes the engine's request
// (7.5, decisions 1 to 5). Nothing here prices or writes: the request built here goes through
// policyChangeSchema and the 6.3 engine like a dialog's, so the rules are the dialogs' exactly.

export type FieldErrors = Record<string, string>;

/** The car add-ons Kerbie can add or remove (decision 1); a fixed list keeps the tools byte-stable */
export const KERBIE_ADDONS = ["breakdown_uk", "motor_legal"] as const;

const values = <T extends { value: string }>(options: readonly T[]) =>
  options.map((o) => o.value) as [T["value"], ...T["value"][]];

const policyNumber = z
  .string()
  .max(20)
  .optional()
  .describe("The policy number, like KRB-482913. Leave it out if they have one car policy.");
const name = z.string().max(50);
const isoDay = z.string().max(10).describe("YYYY-MM-DD");

export const actionInputs = {
  addDriver: z
    .object({
      policyNumber,
      firstName: name,
      lastName: name,
      dateOfBirth: isoDay,
      relationship: z
        .enum(values(relationshipOptions))
        .describe("Their relationship to the customer"),
      employmentStatus: z.enum(values(statusOptions)),
      occupation: z
        .string()
        .max(80)
        .optional()
        .describe("Their job in the customer's words, if employed or self-employed"),
      licenceType: z.enum(["full_uk", "full_eu"]),
      licenceDate: isoDay.describe("YYYY-MM-DD, the day they passed"),
      noClaimsOrConvictions: z
        .boolean()
        .describe(
          "true only if they've had no claims and no driving convictions in the last 5 years",
        ),
    })
    .strict(),
  changeAddons: z
    .object({
      policyNumber,
      add: z.array(z.enum(KERBIE_ADDONS)).max(2),
      remove: z.array(z.enum(KERBIE_ADDONS)).max(2),
    })
    .strict(),
  changeAddress: z
    .object({
      policyNumber,
      postcode: z.string().max(10),
      addressLine1: z.string().max(100),
      addressLine2: z.string().max(100).optional(),
      town: z.string().max(60),
      overnightLocation: z.enum(overnightLocations).describe("Where the car is parked overnight"),
    })
    .strict(),
  removeDriver: z.object({ policyNumber, firstName: name, lastName: name }).strict(),
} satisfies Record<KerbieActionTool, z.ZodObject>;

export type ActionInput<T extends KerbieActionTool> = z.infer<(typeof actionInputs)[T]>;
export type AnyActionInput = { [T in KerbieActionTool]: ActionInput<T> }[KerbieActionTool];

const squash = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** Decision 3: by name among the named drivers; the main driver is never removed */
export function matchDriver(
  stored: StoredCarPolicy,
  firstName: string,
  lastName: string,
):
  | { driverId: string }
  | { error: "check_details"; fields: FieldErrors }
  | { error: "refused"; message: string } {
  const wanted = squash(`${firstName} ${lastName}`);
  const named = [...stored.driverRelationships.keys()].map((id) => ({
    id,
    name: stored.driverNames.get(id) ?? "",
  }));
  const matches = named.filter((d) => squash(d.name) === wanted);
  if (matches.length === 1) return { driverId: matches[0]!.id };
  if (matches.length > 1) {
    return {
      error: "refused",
      message: "Two named drivers are called that. This change needs the policy page.",
    };
  }
  const main = [...stored.driverNames.entries()].find(
    ([id]) => !stored.driverRelationships.has(id),
  );
  if (main && squash(main[1]) === wanted) {
    return {
      error: "refused",
      message: "The main driver can't be removed. Point to the policy page or contact us.",
    };
  }
  const list = named.length ? named.map((d) => d.name).join(", ") : "none";
  const asked = `${firstName.trim()} ${lastName.trim()}`;
  return {
    error: "check_details",
    fields: {
      lastName: `No named driver called ${asked}. The named drivers are ${list}. Ask which one they mean.`,
    },
  };
}

/** Decision 4: the customer's words for a job, matched to the rating version's occupation labels */
export function matchOccupation(
  status: EmploymentStatus,
  text: string | undefined,
  list: readonly { key: string; label: string }[],
): { key: string } | { fields: FieldErrors } {
  if (!isJobStatus(status)) return { key: STATUS_OCCUPATIONS[status] };
  const wanted = squash(text ?? "");
  if (!wanted) {
    return { fields: { occupation: "occupation: no job given. Ask what they do for a living." } };
  }
  const exact = list.filter((o) => squash(o.label) === wanted);
  if (exact.length === 1) return { key: exact[0]!.key };
  const containing = exact.length ? exact : list.filter((o) => squash(o.label).includes(wanted));
  if (containing.length === 1) return { key: containing[0]!.key };
  if (containing.length > 1) {
    const labels = containing
      .slice(0, 5)
      .map((o) => o.label)
      .join(", ");
    return { fields: { occupation: `occupation: several jobs match: ${labels}. Ask which one.` } };
  }
  return {
    fields: {
      occupation: `occupation: no job matches ${text!.trim()}. Ask for their job in other words.`,
    },
  };
}

/** The add-ons after a change, sorted and without repeats */
export function addonsAfter(current: string[], add: string[], remove: string[]): string[] {
  const gone = new Set(remove);
  return [...new Set([...current.filter((a) => !gone.has(a)), ...add])].sort();
}

export interface RequestContext {
  occupations: readonly { key: string; label: string }[];
  /** The add-ons this policy's rating version offers */
  offeredAddons: readonly string[];
}

/** The raw request policyChangeSchema parses: the dialogs' shape, so their rules apply unchanged */
export function buildRequest(
  tool: KerbieActionTool,
  input: AnyActionInput,
  stored: StoredCarPolicy,
  context: RequestContext,
): { change: unknown } | { fields: FieldErrors } | { refused: string } {
  switch (tool) {
    case "addDriver": {
      const d = input as ActionInput<"addDriver">;
      const occupation = matchOccupation(d.employmentStatus, d.occupation, context.occupations);
      if ("fields" in occupation) return occupation;
      return {
        change: {
          kind: "driver_added",
          driver: {
            firstName: d.firstName,
            lastName: d.lastName,
            dateOfBirth: d.dateOfBirth,
            relationship: d.relationship,
            status: d.employmentStatus,
            occupation: occupation.key,
            licenceType: d.licenceType,
            licenceDate: d.licenceDate,
            noClaimsConfirmed: d.noClaimsOrConvictions,
          },
        },
      };
    }
    case "removeDriver": {
      const d = input as ActionInput<"removeDriver">;
      const match = matchDriver(stored, d.firstName, d.lastName);
      if ("driverId" in match)
        return { change: { kind: "driver_removed", driverId: match.driverId } };
      return match.error === "refused" ? { refused: match.message } : { fields: match.fields };
    }
    case "changeAddress": {
      const a = input as ActionInput<"changeAddress">;
      return {
        change: {
          kind: "address",
          postcode: a.postcode,
          addressLine1: a.addressLine1,
          addressLine2: a.addressLine2?.trim() ? a.addressLine2 : null,
          town: a.town,
          overnightLocation: a.overnightLocation,
        },
      };
    }
    case "changeAddons": {
      const c = input as ActionInput<"changeAddons">;
      const missing = c.add.filter((a) => !context.offeredAddons.includes(a));
      if (missing.length) {
        const labels = missing.map((a) => addonCopy(a).label).join(" and ");
        return { fields: { add: `add: ${labels} isn't available on this policy. Say so.` } };
      }
      return {
        change: {
          kind: "cover",
          coverLevel: stored.policy.coverLevel,
          addons: addonsAfter(stored.addons, c.add, c.remove),
          voluntaryExcessPence: stored.policy.voluntaryExcessPence,
        },
      };
    }
  }
}

/** The tool's own field for a schema path: the dialog's names become the tool's */
function fieldFor(path: PropertyKey[]): string {
  const key = path.filter((p) => p !== "driver").join(".");
  if (key === "status") return "employmentStatus";
  if (key === "noClaimsConfirmed") return "noClaimsOrConvictions";
  return key || "change";
}

/** Decision 5: the schema's own message, with the next step for the model */
export function fieldErrorsFrom(error: z.ZodError): FieldErrors {
  const fields: FieldErrors = {};
  for (const issue of error.issues) {
    const field = fieldFor(issue.path);
    if (fields[field]) continue;
    if (field === "noClaimsOrConvictions") {
      fields[field] =
        "Kerb can't add a driver with recent claims or convictions online. Offer contact us.";
    } else if (field === "dateOfBirth" && issue.message === driverErrors.namedUnder17) {
      fields[field] =
        "Named drivers must be 17 or over. Ask the customer to check the date of birth.";
    } else {
      fields[field] = `${issue.message} Ask the customer for it.`;
    }
  }
  return fields;
}
