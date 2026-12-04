import { z } from 'zod';

export const santaReviewEntrySchema = z.object({
  goal_id: z.uuid(),
  merchant_id: z.uuid(),
  customer_id: z.uuid(),
  device_name: z.string(),
  device_price: z.coerce.number().finite(),
  letter: z.string(),
  good_deed: z.string().nullable(),
  verified_amount: z.coerce.number().finite(),
  decision: z.enum(['approved', 'review']),
  chatwoot_attempted_at: z.string().nullable(),
});

export type SantaReviewEntry = z.infer<typeof santaReviewEntrySchema>;
