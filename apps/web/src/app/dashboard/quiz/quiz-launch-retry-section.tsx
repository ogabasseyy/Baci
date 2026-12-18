'use client';

import { parseQuizRetryMaxAttempts } from './quiz-launch-retry';
import {
  QUIZ_RETRY_MAX_ATTEMPTS,
  QUIZ_RETRY_MIN_ATTEMPTS,
} from './quiz-launch-retry-constants';

export function QuizLaunchRetrySection({
  allowRetries,
  mode,
  onAllowRetriesChange,
  onRetryMaxAttemptsChange,
  retryMaxAttempts,
}: {
  allowRetries: boolean;
  mode: 'live' | 'test';
  onAllowRetriesChange: (allowed: boolean) => void;
  onRetryMaxAttemptsChange: (value: string) => void;
  retryMaxAttempts: string;
}) {
  if (mode === 'live') {
    return (
      <p className="border-t pt-2 text-xs text-muted-foreground">
        Retries disabled: live prize quizzes allow 1 attempt per player.
      </p>
    );
  }

  const isRetryCountInvalid =
    allowRetries && parseQuizRetryMaxAttempts(retryMaxAttempts) === null;

  return (
    <div className="grid gap-2 border-t pt-2">
      <label className="flex items-center gap-2 font-medium">
        <input
          checked={allowRetries}
          className="size-4"
          onChange={(event) => onAllowRetriesChange(event.target.checked)}
          type="checkbox"
        />
        Allow retries
      </label>
      {allowRetries ? (
        <div className="grid gap-1.5">
          <label className="grid gap-1.5 font-medium">
            Max attempts per player ({QUIZ_RETRY_MIN_ATTEMPTS}–
            {QUIZ_RETRY_MAX_ATTEMPTS})
            <input
              aria-invalid={isRetryCountInvalid}
              className="h-10 min-w-0 rounded-md border bg-background px-3 text-base md:text-sm"
              max={QUIZ_RETRY_MAX_ATTEMPTS}
              min={QUIZ_RETRY_MIN_ATTEMPTS}
              onChange={(event) => onRetryMaxAttemptsChange(event.target.value)}
              type="number"
              value={retryMaxAttempts}
            />
          </label>
          {isRetryCountInvalid ? (
            <p className="text-xs text-destructive" role="alert">
              Enter a whole number between {QUIZ_RETRY_MIN_ATTEMPTS} and{' '}
              {QUIZ_RETRY_MAX_ATTEMPTS}.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Retries off: each player gets 1 attempt.
        </p>
      )}
    </div>
  );
}
