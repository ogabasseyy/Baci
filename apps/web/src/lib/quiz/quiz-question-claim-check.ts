import type { GeneratedQuizQuestion } from '@/schemas/quiz';

const RECENCY_QUESTION = /\b(?:latest|newest)\b/i;
const UNSUPPORTED_CLAIM =
  /\b(?:most (?:common|popular|widespread)|popular (?:phones?|smartphones?|models?|devices?)|widely used|(?:best|top)[- ]selling|best[- ]sellers?|current flagships?|(?:latest|newest) (?:phones?|smartphones?|models?|devices?|flagships?|releases?)|recently released)\b/i;

// Recognizes common wording for prevalence or recent products. Other claims still need answer-key review.
export function hasUnsupportedQuizQuestionClaim(
  questions: GeneratedQuizQuestion[]
): boolean {
  return questions.some(
    ({ prompt, explanation, options }) =>
      RECENCY_QUESTION.test(prompt) ||
      [prompt, explanation, ...options.map(({ label }) => label)].some((text) =>
        UNSUPPORTED_CLAIM.test(text)
      )
  );
}
