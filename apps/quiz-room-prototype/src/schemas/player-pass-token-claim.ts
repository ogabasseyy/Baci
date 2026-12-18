import { z } from 'zod';

export const playerPassTokenClaimSchema = z.object({
  eventId: z.uuid(),
  userId: z.uuid(),
  deviceHash: z.string().regex(/^[0-9a-f]{64}$/),
  checkInRequestId: z.uuid(),
});
