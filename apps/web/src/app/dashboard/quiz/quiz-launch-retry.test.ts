import { describe, expect, it } from 'vitest';
import { parseQuizRetryMaxAttempts } from './quiz-launch-retry';
import {
  QUIZ_RETRY_DEFAULT_ATTEMPTS,
  QUIZ_RETRY_MAX_ATTEMPTS,
  QUIZ_RETRY_MIN_ATTEMPTS,
} from './quiz-launch-retry-constants';

describe('parseQuizRetryMaxAttempts', () => {
  it('accepts integers within the shared test retry bounds', () => {
    expect(parseQuizRetryMaxAttempts(String(QUIZ_RETRY_MIN_ATTEMPTS))).toBe(
      QUIZ_RETRY_MIN_ATTEMPTS
    );
    expect(parseQuizRetryMaxAttempts(String(QUIZ_RETRY_DEFAULT_ATTEMPTS))).toBe(
      QUIZ_RETRY_DEFAULT_ATTEMPTS
    );
    expect(parseQuizRetryMaxAttempts(String(QUIZ_RETRY_MAX_ATTEMPTS))).toBe(
      QUIZ_RETRY_MAX_ATTEMPTS
    );
    expect(parseQuizRetryMaxAttempts(' 12 ')).toBe(12);
  });

  it('rejects empty, non-integer, and out-of-range values', () => {
    expect(parseQuizRetryMaxAttempts('')).toBeNull();
    expect(parseQuizRetryMaxAttempts('   ')).toBeNull();
    expect(parseQuizRetryMaxAttempts('abc')).toBeNull();
    expect(parseQuizRetryMaxAttempts('3.5')).toBeNull();
    expect(parseQuizRetryMaxAttempts('4abc')).toBeNull();
    expect(parseQuizRetryMaxAttempts('-2')).toBeNull();
    expect(
      parseQuizRetryMaxAttempts(String(QUIZ_RETRY_MIN_ATTEMPTS - 1))
    ).toBeNull();
    expect(
      parseQuizRetryMaxAttempts(String(QUIZ_RETRY_MAX_ATTEMPTS + 1))
    ).toBeNull();
  });
});
