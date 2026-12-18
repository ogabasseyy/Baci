import { z } from 'zod';

export const archiveExclusionCapturePendingSchema = z.strictObject({
  pending: z.literal(true),
});
