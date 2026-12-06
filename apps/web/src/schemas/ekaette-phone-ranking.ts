import { z } from 'zod';

export const ekaettePhoneRankingSchema = z.strictObject({
  preferred: z.union([z.literal(0), z.literal(1), z.null()]),
});
