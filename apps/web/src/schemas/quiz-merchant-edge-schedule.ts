import { z } from 'zod';

export const merchantQuizEdgeScheduleSchema = z.object({
  merchantSlug: z.string().nullable(),
  hasActiveTestEvents: z.boolean(),
  events: z.array(z.unknown()).max(200),
});
