import { quizAnswerBreakdownSchema } from '@baci/shared/schemas/quiz-answer-breakdown';
import { z } from 'zod';

export const quizAnswerBreakdownScopeSchema = z.discriminatedUnion('kind', [
  quizAnswerBreakdownSchema.extend({ kind: z.literal('postgres') }),
  z.object({
    kind: z.literal('edge'),
    customerId: z.uuid(),
    roomId: z.string().regex(/^[0-9a-f-]{36}:room-[0-9]{4}$/),
  }),
]);
