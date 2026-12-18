import { z } from 'zod';

export const archiveActivationPrivacySealSchema = z.object({
  sealed: z.boolean(),
  revision: z.int().min(0).max(2_147_483_647),
});
