import { z } from 'zod';

export const manifestAttemptReaderSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('answer-breakdown'),
      attemptId: z.uuid(),
      eventId: z.uuid(),
      userId: z.uuid(),
      customerId: z.uuid(),
      roomId: z.string().regex(/^[0-9a-f-]{36}:room-[0-9]{4}$/),
    })
    .refine((reader) => reader.roomId.startsWith(`${reader.eventId}:room-`)),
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
  z
    .object({
      kind: z.literal('cancelled-result'),
      attemptId: z.uuid(),
      eventId: z.uuid(),
      userId: z.uuid(),
      customerId: z.uuid(),
      merchantId: z.uuid(),
      roomId: z.string().regex(/^[0-9a-f-]{36}:room-[0-9]{4}$/),
    })
    .refine((reader) => reader.roomId.startsWith(`${reader.eventId}:room-`)),
]);
