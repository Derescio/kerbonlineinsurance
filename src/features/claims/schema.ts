import { z } from "zod";

import { incidentTypes } from "#/server/db/schema/values";

import { ALL_CHIPS, type ChipKey } from "./incident";

// The claim steps' inputs (6.4). These check formats only; the server adds the policy's product
// (which types and chips) and its cover dates (which days).

export const incidentStepSchema = z.object({
  policyReference: z.string().regex(/^KRB-[0-9]{6}$/),
  incidentType: z.enum(incidentTypes),
});

const field = (max: number) => z.string().trim().max(max).optional();

export const thirdPartySchema = z
  .object({
    name: field(100),
    registration: field(100),
    insurerName: field(100),
    policyNumber: field(100),
    phone: field(100),
  })
  .refine((p) => Object.values(p).some((v) => v), {
    message: "Give at least one detail for this person, or remove them",
  });
export type ThirdPartyInput = z.infer<typeof thirdPartySchema>;

const chipsSchema = z.object(
  Object.fromEntries(ALL_CHIPS.map((chip) => [chip, z.boolean().optional()])) as Record<
    ChipKey,
    z.ZodOptional<z.ZodBoolean>
  >,
);

const shape = {
  day: z.iso.date({ message: "Enter the date it happened" }).optional(),
  time: z
    .string()
    .regex(/^([01][0-9]|2[0-3]):(00|15|30|45)$/)
    .nullable()
    .optional(),
  location: z.string().trim().max(200, { message: "Keep this to 200 characters" }).optional(),
  description: z.string().trim().max(2000, { message: "Keep this to 2,000 characters" }).optional(),
  chips: chipsSchema,
  policeAttended: z.boolean(),
  policeReference: z
    .string()
    .trim()
    .max(40, { message: "Keep this to 40 characters" })
    .nullable()
    .optional(),
  thirdParties: z.array(thirdPartySchema).max(3),
};

/** Save and exit: anything blank, as long as what's there is well formed */
export const detailsDraftSchema = z.object(shape);

/** Continue: the date, where and what happened are needed */
export const detailsSubmitSchema = z.object({
  ...shape,
  day: z.iso.date({ message: "Enter the date it happened" }),
  location: z
    .string({ error: "Tell us where it happened" })
    .trim()
    .min(1, { message: "Tell us where it happened" })
    .max(200),
  description: z
    .string({ error: "Tell us what happened" })
    .trim()
    .min(1, { message: "Tell us what happened" })
    .max(2000),
});

export type ClaimDetailsInput = z.infer<typeof detailsDraftSchema>;
