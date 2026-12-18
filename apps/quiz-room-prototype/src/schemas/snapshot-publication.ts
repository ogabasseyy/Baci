import { z } from 'zod';
import { MAX_SNAPSHOT_EVENTS } from '../events-edge-cache';
import { merchantScheduleSlugSchema } from './merchant-schedule-slug';
import { scheduleMerchantIdSchema } from './schedule-merchant-id';

export const snapshotPublicationSchema = z.object({
  merchantId: scheduleMerchantIdSchema,
  merchantSlug: merchantScheduleSlugSchema.optional(),
  hasActiveTestEvents: z.boolean().optional(),
  events: z
    .array(
      z.looseObject({
        id: z.string(),
        status: z.string(),
        startsAt: z.string().nullish(),
        endsAt: z.string().nullish(),
      })
    )
    .max(MAX_SNAPSHOT_EVENTS),
  // Older writers omitted these fields. A supplied timestamp must be valid.
  sourceUpdatedAtMs: z.number().positive().optional(),
  updatedAtMs: z.number().positive().optional(),
});
