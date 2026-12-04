import { quizPlayerBootstrapSchema } from './quiz-player-pass';

jest.mock('@/services/quiz-auth-headers', () => ({}));

const valid = {
  edgeBaseUrl: 'https://quiz.example',
  expiresAtMs: 1001,
  pass: 'bqp1.payload.signature',
};

it('accepts the origin bootstrap contract', () => {
  expect(quizPlayerBootstrapSchema.parse(valid)).toEqual(valid);
});

it.each([
  { edgeBaseUrl: 'http://quiz.example' },
  { edgeBaseUrl: 'invalid' },
  { expiresAtMs: 0 },
  { expiresAtMs: 1.5 },
  { pass: 'bqt1.ticket.signature' },
])('rejects an invalid bootstrap field %j', (field) => {
  expect(
    quizPlayerBootstrapSchema.safeParse({ ...valid, ...field }).success
  ).toBe(false);
});
