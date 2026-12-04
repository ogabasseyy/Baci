import { z } from 'zod';

export const manifestAttemptReaderSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('active'),
    userId: z.uuid(),
    eventId: z.uuid(),
    merchantId: z.uuid(),
    customerId: z.uuid(),
  }),
  z.object({
    kind: z.literal('result'),
    userId: z.uuid(),
    attemptId: z.uuid(),
  }),
  z.object({
    kind: z.literal('result-scoped'),
    userId: z.uuid(),
    attemptId: z.uuid(),
    eventId: z.uuid(),
  }),
]);
