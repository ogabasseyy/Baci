import { z } from 'zod';

export const manualReminderSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('activation'),
    orderId: z.string().uuid(),
    orderItemId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal('inspection'),
    policyId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal('expiry'),
    policyId: z.string().uuid(),
  }),
]);

export type ManualReminderInput = z.infer<typeof manualReminderSchema>;
