import { describe, expect, it } from 'vitest';
import { quizQuestionStructuredOutputSchema } from './quiz-question-output-schema';

const question = {
  correctOptionId: 'a',
  difficulty: 'standard',
  explanation: 'Because.',
  factIds: [] as string[],
  options: [
    { id: 'a', label: 'One' },
    { id: 'b', label: 'Two' },
  ],
  prompt: 'Which is one?',
  topic: 'Numbers',
};

describe('quizQuestionStructuredOutputSchema', () => {
  it('accepts a valid payload, including empty factIds for ungrounded questions', () => {
    expect(
      quizQuestionStructuredOutputSchema.safeParse({ questions: [question] })
        .success
    ).toBe(true);
    expect(
      quizQuestionStructuredOutputSchema.safeParse({ questions: [] }).success
    ).toBe(true);
  });

  it('requires factIds and every other field', () => {
    for (const field of Object.keys(question)) {
      const { [field as keyof typeof question]: _omitted, ...rest } = question;
      expect(
        quizQuestionStructuredOutputSchema.safeParse({ questions: [rest] })
          .success
      ).toBe(false);
    }
  });

  it('rejects wrong field types', () => {
    expect(
      quizQuestionStructuredOutputSchema.safeParse({
        questions: [{ ...question, options: ['One', 'Two'] }],
      }).success
    ).toBe(false);
    expect(
      quizQuestionStructuredOutputSchema.safeParse({
        questions: [{ ...question, factIds: 'f1' }],
      }).success
    ).toBe(false);
  });
});
