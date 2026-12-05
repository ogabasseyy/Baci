import type { GeneratedQuizQuestion } from '@/schemas/quiz';

const RECENT_PRODUCT =
  /\b(?:latest|newest|current) (?:[\p{L}\p{N}-]+ ){0,2}(?:phones?|smartphones?|handsets?|devices?|products?|models?|flagships?|releases?|versions?)\b/iu;
const RECENT_NAMED_RELEASE =
  /\b(?:[Ll]atest|[Nn]ewest|[Cc]urrent) [a-z][A-Z][a-zA-Z0-9-]*\b/;
const UNSUPPORTED_CLAIM =
  /\b(?:most (?:common|popular|widespread)|popular (?:phones?|smartphones?|models?|devices?)|widely used|market[- ]share|(?:best|top)[- ]?selling|best[- ]?sellers?|recent releases?|recently released)\b/i;

// Recognizes common wording for prevalence or recent products. Other claims still need answer-key review.
export function hasUnsupportedQuizQuestionClaim(
  questions: GeneratedQuizQuestion[]
): boolean {
  return questions.some(({ prompt, explanation, options }) =>
    [prompt, explanation, ...options.map(({ label }) => label)].some(
      (text) =>
        UNSUPPORTED_CLAIM.test(text) ||
        RECENT_PRODUCT.test(text) ||
        RECENT_NAMED_RELEASE.test(text)
    )
  );
}
