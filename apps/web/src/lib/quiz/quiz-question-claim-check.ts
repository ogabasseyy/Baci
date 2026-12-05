import type { GeneratedQuizQuestion } from '@/schemas/quiz';

const INSERTION_ORDER =
  /\b(?:latest|newest) (?:item|entry|element|node) (?:added|inserted|pushed)\b/gi;
const UNSUPPORTED_CLAIM =
  /\b(?:most (?:common|popular|widespread)|popular (?:phones?|smartphones?|models?|devices?)|widely used|market[- ]share|(?:best|top)[- ]?selling|best[- ]?sellers?|current flagships?|latest|newest|recent releases?|recently released)\b/i;

// Recognizes common wording for prevalence or recent products. Other claims still need answer-key review.
export function hasUnsupportedQuizQuestionClaim(
  questions: GeneratedQuizQuestion[]
): boolean {
  return questions.some(({ prompt, explanation, options }) =>
    [prompt, explanation, ...options.map(({ label }) => label)].some((text) =>
      UNSUPPORTED_CLAIM.test(text.replace(INSERTION_ORDER, ' '))
    )
  );
}
