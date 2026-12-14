import { z } from 'zod';
export const vpsCardReference = z.strictObject({
  id: z.guid(),
  variantId: z.guid().nullable(),
});
