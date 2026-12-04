import { z } from 'zod';

export const oxygenHomeResumeSchema = z.object({
  orderId: z.uuid(), // Keep the same order ID contract as the Oxygen checkout API.
  needsBankLink: z.boolean(),
});

export type OxygenHomeResume = z.infer<typeof oxygenHomeResumeSchema>;
