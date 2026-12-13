import { beforeEach, expect, it, jest } from '@jest/globals';
import { fetchQuizBreakdown } from './quiz-breakdown';
import { requestQuizV2 } from './quiz-request';

jest.mock('./quiz-request', () => ({
  requestQuizV2: jest.fn(),
}));

const scope = {
  attemptId: 'attempt/1',
  eventId: 'event/1',
  expectedUserId: 'player-1',
};
const signal = new AbortController().signal;
const expectedRequest = [
  { method: 'GET', signal },
  expect.anything(),
  {
    expectedUserId: 'player-1',
  },
] as const;

beforeEach(() => {
  jest.clearAllMocks();
});

it('fetches the issued answers for the same player and attempt', async () => {
  const breakdown = [
    {
      questionText: 'Question',
      correctOptionLabel: 'Correct',
      selectedOptionLabel: null,
      isCorrect: false,
    },
  ];
  jest.mocked(requestQuizV2).mockResolvedValue({ breakdown });
  await expect(fetchQuizBreakdown(scope, signal)).resolves.toEqual(breakdown);
  expect(requestQuizV2).toHaveBeenCalledWith(
    '/api/quiz/attempts/attempt%2F1/breakdown?eventId=event%2F1',
    ...expectedRequest
  );
});
