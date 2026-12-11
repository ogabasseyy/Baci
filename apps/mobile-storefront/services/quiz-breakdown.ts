import { z } from 'zod';
import { requestQuizV2 } from './quiz-request';

const quizBreakdownResponseSchema = z.object({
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

export type QuizBreakdown = z.infer<
  typeof quizBreakdownResponseSchema
>['breakdown'];

export interface QuizBreakdownScope {
  attemptId: string;
  eventId: string;
  expectedUserId: string;
}

export async function fetchQuizBreakdown(
  { attemptId, eventId, expectedUserId }: QuizBreakdownScope,
  signal: AbortSignal
): Promise<QuizBreakdown> {
  const query = new URLSearchParams({ eventId });
  const response = await requestQuizV2(
    `/api/quiz/attempts/${encodeURIComponent(attemptId)}/breakdown?${query}`,
    { method: 'GET', signal },
    quizBreakdownResponseSchema,
    { expectedUserId }
  );
  return response.breakdown;
}
