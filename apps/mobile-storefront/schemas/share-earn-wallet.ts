import { z } from 'zod';
export const refundAccountStatus = z.object({
  state: z.string(),
  tail: z.string().optional(),
  payoutReady: z.boolean().optional(),
  banks: z.array(z.object({ name: z.string(), code: z.string() })).optional(),
});
export type RefundAccountStatus = z.infer<typeof refundAccountStatus>;
const amount = z.number().nonnegative();
const commissions = z.object({
  handle: z.string().nullable(),
  pending: amount,
  held: amount,
  available: amount,
  requested: amount,
  paid: amount,
});
export const commissionResponse = commissions.nullable();
export type CommissionDetails = z.infer<typeof commissions>;
