import { z } from 'zod';

export const archivePartHeaderSchema = z.object({
  previous: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});
