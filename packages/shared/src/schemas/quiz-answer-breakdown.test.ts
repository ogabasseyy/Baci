import { expect, it } from 'vitest';
import { quizAnswerBreakdownSchema } from './quiz-answer-breakdown';

const answeredQuestion = {
  questionText: 'What is two plus two?',
  selectedOptionLabel: 'Four',
  correctOptionLabel: 'Four',
  isCorrect: true,
};

it('accepts answered questions and preserves an unanswered selection as null', () => {
  const breakdown = [
    answeredQuestion,
    { ...answeredQuestion, selectedOptionLabel: null, isCorrect: false },
  ];
  expect(quizAnswerBreakdownSchema.parse({ breakdown })).toEqual({ breakdown });
});

it('rejects an empty or malformed breakdown', () => {
  expect(quizAnswerBreakdownSchema.safeParse({ breakdown: [] }).success).toBe(
    false
  );
  expect(
    quizAnswerBreakdownSchema.safeParse({
      breakdown: [{ ...answeredQuestion, correctOptionLabel: null }],
    }).success
  ).toBe(false);
  expect(
    quizAnswerBreakdownSchema.safeParse({
      breakdown: [{ ...answeredQuestion, isCorrect: 'true' }],
    }).success
  ).toBe(false);
});
