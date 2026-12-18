import { expect, it } from 'vitest';
import { archiveAttemptSchema } from './archive-attempt';

const attempt = {
  attemptId: 'attempt',
  customerId: 'customer',
  userId: 'user',
  merchantId: 'merchant',
  leaderboardUsername: '',
  status: 'submitted',
  score: 1,
  elapsedMs: 900,
  submittedAtMs: 1_700_000_000_000,
  blocked: false,
  deleted: false,
  totalQuestions: 3,
};

it('projects the ranking fields without copying the answer bundle', () => {
  expect(
    archiveAttemptSchema.parse({ ...attempt, bundle: { answers: [] } })
  ).toEqual({ ...attempt, hasTimelyAnswer: false });
});

it('rejects a score outside the question count', () => {
  expect(archiveAttemptSchema.safeParse({ ...attempt, score: 4 }).success).toBe(
    false
  );
});
