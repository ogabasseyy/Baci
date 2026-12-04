import { z } from 'zod';

export const oxygenHomeResumeSchema = z.object({
  orderId: z.guid(), // PostgreSQL UUID values do not require RFC version bits.
  needsBankLink: z.boolean(),
});

export type OxygenHomeResume = z.infer<typeof oxygenHomeResumeSchema>;
