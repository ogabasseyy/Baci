import { z } from 'zod';

export const captureSelection = z.strictObject({
  buildId: z.uuid(),
  routeId: z.string().min(1).max(240),
  idempotencyKey: z.uuid(),
});
