import { z } from 'zod';

// Postgres numeric fields can arrive as numbers or decimal text.
const postgresDecimal = z.union([
  z.number(),
  z
    .string()
    .regex(/^\d+(?:\.\d+)?$/)
    .transform(Number),
]);

export const santaReviewEntrySchema = z.object({
  goal_id: z.uuid(),
  merchant_id: z.uuid(),
  customer_id: z.uuid(),
  device_name: z.string(),
  device_price: postgresDecimal.pipe(z.number().finite().positive()),
  letter: z.string(),
  good_deed: z.string().nullable(),
  verified_amount: postgresDecimal.pipe(z.number().finite().nonnegative()),
  decision: z.enum(['approved', 'review']),
  chatwoot_attempted_at: z.string().nullable(),
});

export type SantaReviewEntry = z.infer<typeof santaReviewEntrySchema>;
