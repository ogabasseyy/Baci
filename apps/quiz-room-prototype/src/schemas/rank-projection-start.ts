import { z } from 'zod';

export const rankProjectionTimingSchema = z
  .object({
    startsAtMs: z.number(),
    endsAtMs: z.number(),
  })
  .refine(({ startsAtMs, endsAtMs }) => endsAtMs > startsAtMs);

export const rankProjectionStartSchema = rankProjectionTimingSchema.safeExtend({
  eventId: z.string().min(1),
  merchantId: z.string().min(1),
});
