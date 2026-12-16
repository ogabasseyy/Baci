import { z } from 'zod';

export const insuranceRenewSchema = z.object({
  policyId: z.string().uuid(),
  previewOnly: z.boolean().optional().default(false),
});

export type InsuranceRenewInput = z.infer<typeof insuranceRenewSchema>;
