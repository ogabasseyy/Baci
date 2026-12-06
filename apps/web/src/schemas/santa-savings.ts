import { z } from 'zod';

// The pinned Zod string limit counts Unicode code points, like SQL char_length.
export const santaSavingsLetterSchema = z
  .object({
    goodDeed: z.string().trim().min(1).max(1000).optional(),
    letter: z.string().trim().min(1).max(1500),
  })
  .strict();
