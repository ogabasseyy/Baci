import { z } from 'zod';

const index = z.union([z.literal(0), z.literal(1), z.null()]);
export const ekaettePhoneRankingSchema = z.strictObject({
  preferred: index,
  choice: index.optional(),
  tiers: z
    .array(z.number().int().min(1).max(16384).nullable())
    .length(2)
    .nullish()
    .transform((tiers) => tiers ?? undefined)
    .optional(),
  explanation: z
    .string()
    .trim()
    .min(1)
    .max(420)
    .refine((text) => !/[<>[\]@\p{Sc}]|:\/\//u.test(text))
    .optional(),
});
export type PhoneAssessment = z.infer<typeof ekaettePhoneRankingSchema>;

// A technical explanation never selects merchandise. Keep the validated
// explanation even if the model also emits irrelevant offer fields.
export const ekaetteTechnicalSchema = ekaettePhoneRankingSchema
  .pick({ preferred: true, explanation: true })
  .strip()
  .required({ explanation: true });
