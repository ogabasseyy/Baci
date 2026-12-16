import { z } from 'zod';

export const reconcilePolicySchema = z.object({
  policyId: z.uuid('Invalid policy ID'),
});

export type ReconcilePolicyInput = z.infer<typeof reconcilePolicySchema>;
