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

  it('accepts incidental time wording in a stable concept question', () => {
    expect(
      hasUnsupportedQuizQuestionClaim([
        {
          ...stableQuestion,
          topic: 'Latest phones',
          prompt: 'What does USB-C describe?',
          explanation:
            'USB-C describes a connector shape and is currently used by many devices.',
        },
      ])
    ).toBe(false);
  });

  it.each([
    'Which data structure removes the latest element pushed first?',
    'Which data structure picks the newest element?',
    'Which data structure picks the element that was added latest?',
    'What is the latest possible arrival time with this timetable?',
    'Who was the newest member at the end of the fixed historical timeline?',
    'Who was the newest Roman emperor in this fixed historical timeline?',
  ])('accepts incidental recency wording in stable questions', (prompt) => {
    expect(
      hasUnsupportedQuizQuestionClaim([
        {
          ...stableQuestion,
          prompt,
          options: [
            { id: 'a', label: 'A queue' },
            { id: 'b', label: 'A stack' },
          ],
          explanation: 'A stack removes the latest item added first.',
          topic: 'Data structures',
        },
      ])
    ).toBe(false);
  });

  it.each([
    { prompt: 'What was the most common phone resolution in 2023?' },
    { explanation: 'This was the most widely used resolution.' },
    { options: [{ id: 'a', label: 'The top-selling iPhone' }] },
    { prompt: 'Which is a popular phone among students?' },
    { prompt: 'What connector does the current flagship use?' },
    { explanation: 'This model was recently released.' },
    { prompt: 'What is Apple’s latest iPhone?' },
    { prompt: 'Which is the newest Galaxy handset?' },
    { prompt: 'What is the latest Samsung Galaxy phone?' },
    { prompt: 'Which connector does the current iPhone use?' },
    { prompt: 'Which brand had the largest market share in 2025?' },
    { prompt: 'Which brand made the bestselling handset that year?' },
    { explanation: 'That is the latest iPhone.' },
    { options: [{ id: 'a', label: 'The newest Galaxy handset' }] },
  ])('flags unsupported claims in any displayed field', (changes) => {
    expect(
      hasUnsupportedQuizQuestionClaim([{ ...stableQuestion, ...changes }])
    ).toBe(true);
  });
});
