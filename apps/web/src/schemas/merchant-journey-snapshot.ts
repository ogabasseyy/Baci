import { z } from 'zod';
export const merchantJourneySnapshot = z.object({
  resolution_status: z.literal('found'),
  merchant_data: z.object({
    id: z.string(),
    slug: z.string(),
    is_published: z.literal(true),
  }),
  feature_settings: z.object({
    customer_device_savings_enabled: z.boolean().nullish(),
    oxygen_enabled: z.boolean().nullish(),
  }),
});
