import { expect, it } from 'vitest';
import { quizAnswerBreakdownScopeSchema } from './quiz-answer-breakdown-scope';

const edgeScope = {
  kind: 'edge',
  customerId: '11111111-1111-4111-8111-111111111111',
  roomId: '22222222-2222-4222-8222-222222222222:room-0002',
};

it('accepts Edge identity and PostgreSQL breakdowns', () => {
  expect(quizAnswerBreakdownScopeSchema.parse(edgeScope)).toEqual(edgeScope);
  const postgresScope = {
    kind: 'postgres',
    breakdown: [
      {
        questionText: 'What is two plus two?',
        selectedOptionLabel: null,
        correctOptionLabel: 'Four',
        isCorrect: false,
      },
    ],
  };
  expect(quizAnswerBreakdownScopeSchema.parse(postgresScope)).toEqual(
    postgresScope
  );
});

it('rejects invalid kinds and malformed Edge owner and room identifiers', () => {
  for (const malformedScope of [
    { ...edgeScope, kind: 'worker' },
    { ...edgeScope, customerId: 'invalid' },
    { ...edgeScope, roomId: 'invalid:room-0002' },
    { ...edgeScope, roomId: edgeScope.roomId.replace('0002', '02') },
  ]) {
    expect(
      quizAnswerBreakdownScopeSchema.safeParse(malformedScope).success
    ).toBe(false);
  }
});
