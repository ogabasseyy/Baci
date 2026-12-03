import { z } from 'zod';

export const snapshotPublicationSchema = z.looseObject({
  updatedAtMs: z.number().optional().catch(undefined),
});
