import { z } from 'zod';
export const vpsCardReference = z.strictObject({
  id: z.guid(),
  slug: z
    .string()
    .max(180)
    .regex(/^[a-z0-9][a-z0-9_-]*$/),
  variantId: z.guid().nullable(),
});
