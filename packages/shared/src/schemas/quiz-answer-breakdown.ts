import { z } from 'zod';

export const quizAnswerBreakdownSchema = z.object({
  breakdown: z
    .array(
      z.object({
        questionText: z.string(),
        selectedOptionLabel: z.string().nullable(),
        correctOptionLabel: z.string(),
        isCorrect: z.boolean(),
      })
    )
    .min(1),
});
