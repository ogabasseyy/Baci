import { z } from 'zod';

// Project only the public acknowledgement. Supply status from the durable
// request record, never from provider acceptance or cached observations.
export const jumiaProductManualUpdateResponseSchema = z.object({
  requestId: z.uuid(),
  status: z.enum([
    'queued',
    'submitting',
    'processing',
    'confirmed',
    'failed',
    'submission_unknown',
    'cancelled',
  ]),
});
