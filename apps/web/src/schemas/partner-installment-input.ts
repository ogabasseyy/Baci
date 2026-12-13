import { z } from 'zod';

export const partnerInstallmentInputSchema = z.strictObject({
  amount_minor: z.int().positive(),
});
