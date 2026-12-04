import { z } from 'zod';

export const manifestLeaderboardReaderSchema = z.object({
  eventId: z.uuid(),
  userId: z.uuid(),
  customerId: z.uuid(),
  merchantId: z.uuid(),
});
