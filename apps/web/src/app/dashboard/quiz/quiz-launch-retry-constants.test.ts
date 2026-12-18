import {
  QUIZ_TEST_DEFAULT_MAX_ATTEMPTS,
  QUIZ_TEST_MAX_MAX_ATTEMPTS,
  QUIZ_TEST_MIN_MAX_ATTEMPTS,
} from '@baci/shared/constants';
import { describe, expect, it } from 'vitest';
import {
  QUIZ_RETRY_DEFAULT_ATTEMPTS,
  QUIZ_RETRY_MAX_ATTEMPTS,
  QUIZ_RETRY_MIN_ATTEMPTS,
} from './quiz-launch-retry-constants';

describe('quiz-launch-retry-constants', () => {
  it('aligns retry bounds with the shared test-attempt contract', () => {
    expect(QUIZ_RETRY_MIN_ATTEMPTS).toBe(QUIZ_TEST_MIN_MAX_ATTEMPTS + 1);
    expect(QUIZ_RETRY_MAX_ATTEMPTS).toBe(QUIZ_TEST_MAX_MAX_ATTEMPTS);
    expect(QUIZ_RETRY_DEFAULT_ATTEMPTS).toBe(QUIZ_TEST_DEFAULT_MAX_ATTEMPTS);
    expect(QUIZ_RETRY_DEFAULT_ATTEMPTS).toBeGreaterThanOrEqual(
      QUIZ_RETRY_MIN_ATTEMPTS
    );
    expect(QUIZ_RETRY_DEFAULT_ATTEMPTS).toBeLessThanOrEqual(
      QUIZ_RETRY_MAX_ATTEMPTS
    );
  });
});
