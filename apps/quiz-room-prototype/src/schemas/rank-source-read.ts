import { z } from 'zod';
import { quizControlStateSchema } from './quiz-control-state';

const eventRead = z.object({
  eventId: z.string().min(1).max(256),
  control: quizControlStateSchema,
});

// Legacy customer IDs may have non-hex suffixes. The caller takes at most
// three code points and keeps this exact suffix when it routes a legacy lane.
const bucket = z
  .string()
  .min(1)
  .max(6)
  .refine((value) => Array.from(value).length <= 3);

export const rankSourceReadSchema = z.discriminatedUnion('kind', [
  eventRead.extend({ kind: z.literal('standings') }),
  eventRead.extend({
    kind: z.literal('positions'),
    bucket,
    version: z.int().nonnegative(),
  }),
]);
