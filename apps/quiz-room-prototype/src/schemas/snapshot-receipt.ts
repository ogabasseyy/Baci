import { z } from 'zod';

export const snapshotReceiptSchema = z.object({
  applied: z.boolean(),
  mirrored: z.boolean().optional(),
  snapshot: z.unknown().optional(),
});
