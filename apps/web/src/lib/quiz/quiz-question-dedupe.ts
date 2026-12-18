import type { GeneratedQuizQuestion } from '@/schemas/quiz';

/**
 * Stem similarity (Jaccard over content tokens) at or above which two questions
 * count as the same question.
 */
export const QUIZ_STEM_DUPLICATE_THRESHOLD = 0.5;
/**
 * Lower bar used when both questions also have the same correct answer text,
 * e.g. "max refresh rate" asked twice with the answer "120 Hz".
 */
export const QUIZ_STEM_SAME_ANSWER_THRESHOLD = 0.25;

const STOP_WORDS = new Set(
  'a an the of in on at to for is are was were be what which who whom how does do did that this these those by with as and or its it from into can will has have had than'.split(
    ' '
  )
);

function tokenize(text: string, ignore: ReadonlySet<string>): Set<string> {
  const tokens = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}+#]+/u)
    .filter((token) => token.length > 0);
  return new Set(
    tokens.filter((token) => !STOP_WORDS.has(token) && !ignore.has(token))
  );
}

function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared++;
  return shared / (left.size + right.size - shared);
}

// Tokens like "c++" or "c#" change the meaning of an otherwise identical stem.
function symbolTokens(tokens: ReadonlySet<string>): string {
  return [...tokens]
    .filter((token) => /[+#]/.test(token))
    .sort()
    .join('|');
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s?.!]+$/, '');
}

function correctAnswerText(question: GeneratedQuizQuestion): string {
  const label =
    question.options.find((option) => option.id === question.correctOptionId)
      ?.label ?? '';
  return normalizeText(label);
}

function factKey(question: GeneratedQuizQuestion): string | null {
  const ids = [...new Set(question.factIds ?? [])].sort();
  return ids.length > 0 ? ids.join('|') : null;
}

interface SeenQuestion {
  answer: string;
  factIds: ReadonlySet<string>;
  stem: string;
  tokens: Set<string>;
}

function sharesFactId(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>
): boolean {
  for (const id of left) if (right.has(id)) return true;
  return false;
}

/**
 * Tracks accepted questions and reports repeats: the same fact set, an
 * identical stem, a near-identical stem (Jaccard >= 0.5), or a similar stem
 * (>= 0.25) with the same correct answer. `ignoreText` (topics, product names)
 * is removed from stems so shared product words do not inflate similarity.
 */
export function createQuizQuestionDeduper(ignoreText: readonly string[] = []) {
  const ignore = tokenize(ignoreText.join(' '), new Set());
  const factKeys = new Set<string>();
  const seen: SeenQuestion[] = [];

  return {
    /** Records the question and returns true when it is new; false when it repeats. */
    accept(question: GeneratedQuizQuestion): boolean {
      const key = factKey(question);
      const factIds = new Set(question.factIds ?? []);
      const stem = normalizeText(question.prompt);
      const tokens = tokenize(question.prompt, ignore);
      const answer = correctAnswerText(question);

      if (key && factKeys.has(key)) return false;
      for (const previous of seen) {
        if (previous.stem === stem) return false;
        if (symbolTokens(tokens) !== symbolTokens(previous.tokens)) continue;
        const distinctCitedSpecs =
          factIds.size > 0 &&
          previous.factIds.size > 0 &&
          !sharesFactId(factIds, previous.factIds) &&
          (!answer || answer !== previous.answer);
        if (distinctCitedSpecs) continue;
        const similarity = jaccard(tokens, previous.tokens);
        if (similarity >= QUIZ_STEM_DUPLICATE_THRESHOLD) return false;
        if (
          answer &&
          answer === previous.answer &&
          similarity >= QUIZ_STEM_SAME_ANSWER_THRESHOLD
        ) {
          return false;
        }
      }

      if (key) factKeys.add(key);
      seen.push({ answer, factIds, stem, tokens });
      return true;
    },
  };
}
