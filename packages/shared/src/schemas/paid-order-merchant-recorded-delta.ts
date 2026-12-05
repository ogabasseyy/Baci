import { z } from 'zod';

export const merchantRecordedDeltaSchema = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('cash') }),
  z.strictObject({
    method: z.literal(['bank_transfer', 'pos']),
    receiptReference: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]{7,99}$/),
  }),
]);
