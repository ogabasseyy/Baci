import { z } from 'zod';

const stateSchema = z.object({
  state: z.enum([
    'available',
    'disabled',
    'pending',
    'verified',
    'failed',
    'claimed',
    'bound',
    'review',
  ]),
  tail: z
    .string()
    .regex(/^\d{3}$/)
    .optional(),
});

export const refundAccountRow = z.object({ result: stateSchema });
export const commissionDestinationRow = z.object({
  result: z.object({ bank: z.string().optional(), ready: z.boolean() }),
});
export const payoutAccountInput = z.strictObject({
  action: z.literal('payout'),
  account: z.string().regex(/^\d{10}$/),
});
export const walletResultRow = z.object({ result: z.unknown() });
export const commissionList = z.object({ items: z.array(z.unknown()) });
