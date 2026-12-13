import type { GeneratedQuizQuestion } from '@/schemas/quiz';
import { hasUnsupportedQuizQuestionClaim } from './quiz-question-claim-check';

interface QuizClaimPartition {
  accepted: GeneratedQuizQuestion[];
  rejected: GeneratedQuizQuestion[];
}

// Filters per question so one loose option never discards a whole batch.
export function partitionQuizQuestionsByClaim(
  questions: GeneratedQuizQuestion[]
): QuizClaimPartition {
  const accepted: GeneratedQuizQuestion[] = [];
  const rejected: GeneratedQuizQuestion[] = [];
  for (const question of questions) {
    if (hasUnsupportedQuizQuestionClaim([question])) rejected.push(question);
    else accepted.push(question);
  }
  return { accepted, rejected };
}
