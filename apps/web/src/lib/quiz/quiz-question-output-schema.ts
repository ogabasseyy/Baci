import { z } from 'zod';

/**
 * Flat, strict-mode-friendly schema (every field required, no unions) used for
 * OpenAI structured output. Optional fields are expressed as empty arrays.
 * The result is still validated by `generatedQuizQuestionsSchema` afterwards.
 */
export const quizQuestionStructuredOutputSchema = z.object({
  questions: z.array(
    z.object({
      correctOptionId: z.string(),
      difficulty: z.string(),
      explanation: z.string(),
      factIds: z.array(z.string()),
      options: z.array(z.object({ id: z.string(), label: z.string() })),
      prompt: z.string(),
      topic: z.string(),
    })
  ),
});
