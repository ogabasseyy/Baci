import {
  QUIZ_TEST_DEFAULT_MAX_ATTEMPTS,
  QUIZ_TEST_MAX_MAX_ATTEMPTS,
  QUIZ_TEST_MIN_MAX_ATTEMPTS,
} from '@baci/shared/constants';

/** Retries-enabled test quizzes require at least 2 attempts (1 means retries off). */
export const QUIZ_RETRY_MIN_ATTEMPTS = QUIZ_TEST_MIN_MAX_ATTEMPTS + 1;
export const QUIZ_RETRY_MAX_ATTEMPTS = QUIZ_TEST_MAX_MAX_ATTEMPTS;
export const QUIZ_RETRY_DEFAULT_ATTEMPTS = QUIZ_TEST_DEFAULT_MAX_ATTEMPTS;

export function parseQuizRetryMaxAttempts(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < QUIZ_RETRY_MIN_ATTEMPTS ||
    parsed > QUIZ_RETRY_MAX_ATTEMPTS
  ) {
    return null;
  }
  return parsed;
}
