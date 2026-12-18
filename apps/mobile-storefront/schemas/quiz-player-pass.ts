import { z } from 'zod';
import { isSafeQuizEdgeBaseUrl } from '@/services/quiz-request';
export const quizPlayerBootstrapSchema = z.object({
  pass: z.string().startsWith('bqp1.'),
  expiresAtMs: z.number().int().positive(),
  edgeBaseUrl: z.string().url().refine(isSafeQuizEdgeBaseUrl),
});
