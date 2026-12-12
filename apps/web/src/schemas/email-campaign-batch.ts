import { z } from 'zod';

export const emailCampaignBatchSchema = z.object({
  total: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
  deferred: z.boolean(),
  recipients: z
    .array(z.object({ email: z.string().min(1), name: z.string().nullable() }))
    .max(500),
});
