import { describe, expect, it } from 'vitest';
import type { GeneratedQuizQuestion } from '@/schemas/quiz';
import { hasUnsupportedQuizQuestionClaim } from './quiz-question-claim-check';

const stableQuestion: GeneratedQuizQuestion = {
  correctOptionId: 'b',
  difficulty: 'standard',
  explanation: 'USB-C arrived on the iPhone 15 family.',
  options: [
    { id: 'a', label: 'iPhone 13' },
    { id: 'b', label: 'iPhone 15' },
  ],
  prompt: 'Which iPhone model introduced USB-C?',
  topic: 'iPhone buying advice',
};

describe('quiz question claim check', () => {
  it('accepts stable trivia about a specific model', () => {
    expect(hasUnsupportedQuizQuestionClaim([stableQuestion])).toBe(false);
  });

  it.each([
    { prompt: 'What was the most common phone resolution in 2023?' },
    { explanation: 'This was the most widely used resolution.' },
    { options: [{ id: 'a', label: 'The latest iPhone' }] },
  ])('flags unsupported claims in any displayed field', (changes) => {
    expect(
      hasUnsupportedQuizQuestionClaim([{ ...stableQuestion, ...changes }])
    ).toBe(true);
  });
});
