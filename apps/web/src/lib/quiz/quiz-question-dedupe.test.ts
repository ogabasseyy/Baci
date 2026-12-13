import { describe, expect, it } from 'vitest';
import type { GeneratedQuizQuestion } from '@/schemas/quiz';
import {
  createQuizQuestionDeduper,
  QUIZ_STEM_DUPLICATE_THRESHOLD,
} from './quiz-question-dedupe';

function q(
  prompt: string,
  answer: string,
  factIds?: string[]
): GeneratedQuizQuestion {
  return {
    correctOptionId: 'a',
    difficulty: 'standard',
    explanation: 'Because.',
    ...(factIds ? { factIds } : {}),
    options: [
      { id: 'a', label: answer },
      { id: 'b', label: 'Something else' },
    ],
    prompt,
    topic: 'Redmi Note 17 Pro Max 5G specs',
  };
}

const ignore = ['Redmi Note 17 Pro Max 5G specs'];

describe('createQuizQuestionDeduper', () => {
  it('drops a second question that uses the same fact set, keeping the first', () => {
    const deduper = createQuizQuestionDeduper(ignore);
    expect(
      deduper.accept(q('Which storage standard is used?', 'UFS 4.1', ['f2']))
    ).toBe(true);
    expect(
      deduper.accept(
        q('Name the flash memory generation fitted.', 'UFS 4.0', ['f2'])
      )
    ).toBe(false);
  });

  it('treats the same fact ids in a different order as the same set', () => {
    const deduper = createQuizQuestionDeduper(ignore);
    deduper.accept(q('First stem about alpha?', 'A1', ['f1', 'f2']));
    expect(
      deduper.accept(q('Second stem about beta?', 'B1', ['f2', 'f1']))
    ).toBe(false);
  });

  it('drops near-duplicate stems even with different wording and no fact ids', () => {
    const deduper = createQuizQuestionDeduper(ignore);
    expect(
      deduper.accept(
        q(
          'What is the maximum refresh rate of the Redmi Note 17 Pro Max 5G display?',
          '120 Hz'
        )
      )
    ).toBe(true);
    expect(
      deduper.accept(
        q(
          'The display on the Redmi Note 17 Pro Max 5G supports what peak refresh rate?',
          '144 Hz'
        )
      )
    ).toBe(false);
    expect(QUIZ_STEM_DUPLICATE_THRESHOLD).toBe(0.5);
  });

  it('drops a moderately similar stem only when the correct answer text matches', () => {
    const deduper = createQuizQuestionDeduper(ignore);
    deduper.accept(
      q('Which memory type does the phone use for RAM?', 'LPDDR5X')
    );
    expect(
      deduper.accept(q('What RAM memory technology is fitted?', 'LPDDR5X'))
    ).toBe(false);
  });

  it('keeps questions about different specs that share product words', () => {
    const deduper = createQuizQuestionDeduper(ignore);
    expect(
      deduper.accept(
        q('What is the RAM type of the Redmi Note 17 Pro Max 5G?', 'LPDDR5X', [
          'f1',
        ])
      )
    ).toBe(true);
    expect(
      deduper.accept(
        q(
          'What is the storage type of the Redmi Note 17 Pro Max 5G?',
          'UFS 4.1',
          ['f2']
        )
      )
    ).toBe(true);
  });

  it('keeps symbol-distinct stems such as C++ and C#', () => {
    const deduper = createQuizQuestionDeduper();
    expect(
      deduper.accept(q('Which keyword declares a class in C++?', 'class'))
    ).toBe(true);
    expect(
      deduper.accept(q('Which keyword declares a class in C#?', 'class'))
    ).toBe(true);
  });

  it('keeps distinct cited specifications with high token overlap and different answers', () => {
    const deduper = createQuizQuestionDeduper(ignore);
    expect(
      deduper.accept(
        q(
          'What is the maximum wired charging power of the Redmi Note 17 Pro Max 5G?',
          '67 W',
          ['f1']
        )
      )
    ).toBe(true);
    expect(
      deduper.accept(
        q(
          'What is the maximum wireless charging power of the Redmi Note 17 Pro Max 5G?',
          '30 W',
          ['f2']
        )
      )
    ).toBe(true);
  });
});
