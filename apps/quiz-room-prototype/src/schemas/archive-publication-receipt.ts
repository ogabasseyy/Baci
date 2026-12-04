import { z } from 'zod';

export const archivePublicationReceiptSchema = z.object({
  eventId: z.string().min(1).max(64),
  publicationVersion: z.string().regex(/^[0-9a-f]{64}$/),
  revision: z.int().min(0).max(2_147_483_647),
  committed: z.boolean(),
});
