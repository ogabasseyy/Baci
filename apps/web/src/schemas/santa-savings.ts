import { z } from 'zod';

export const santaSavingsLetterSchema = z
  .object({
    goodDeed: z.string().trim().min(1).max(1000).optional(),
    letter: z.string().trim().min(1).max(1500),
  })
  .strict();
