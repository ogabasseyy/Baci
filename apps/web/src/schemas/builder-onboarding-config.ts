import { z } from 'zod';

export const builderOnboardingConfigSchema = z.object({
  clientId: z.uuid(),
  email: z.email().max(254),
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
