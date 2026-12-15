import { z } from 'zod';
export const merchantJourneyResponse = z.strictObject({
  version: z.number().int().positive(),
  location: z.string(),
  actions: z.array(z.enum(['device_savings', 'instalments'])).max(2),
});
