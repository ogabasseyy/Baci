import {
  QUIZ_RETRY_MAX_ATTEMPTS,
  QUIZ_RETRY_MIN_ATTEMPTS,
} from './quiz-launch-retry-constants';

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
