import type { GeneratedQuizQuestion } from '@/schemas/quiz';

const PREVALENCE_OR_RECENCY =
  /\b(?:most (?:common|popular|widely used)|best[- ]selling|market share|latest|newest|currently)\b/i;

export function hasUnsupportedQuizQuestionClaim(
  questions: GeneratedQuizQuestion[]
): boolean {
  return questions.some(({ prompt, explanation, options }) =>
    [prompt, explanation, ...options.map(({ label }) => label)].some((text) =>
      PREVALENCE_OR_RECENCY.test(text)
    )
  );
}
