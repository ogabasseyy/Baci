'use client';

export const QUIZ_RETRY_MIN_ATTEMPTS = 2;
export const QUIZ_RETRY_MAX_ATTEMPTS = 10;
export const QUIZ_RETRY_DEFAULT_ATTEMPTS = 3;

export function normalizeQuizRetryMaxAttempts(raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return QUIZ_RETRY_DEFAULT_ATTEMPTS;
  return Math.min(
    QUIZ_RETRY_MAX_ATTEMPTS,
    Math.max(QUIZ_RETRY_MIN_ATTEMPTS, parsed)
  );
}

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
        <label className="grid gap-1.5 font-medium">
          Max attempts per player ({QUIZ_RETRY_MIN_ATTEMPTS}–
          {QUIZ_RETRY_MAX_ATTEMPTS})
          <input
            className="h-10 min-w-0 rounded-md border bg-background px-3 text-base md:text-sm"
            max={QUIZ_RETRY_MAX_ATTEMPTS}
            min={QUIZ_RETRY_MIN_ATTEMPTS}
            onChange={(event) => onRetryMaxAttemptsChange(event.target.value)}
            type="number"
            value={retryMaxAttempts}
          />
        </label>
      ) : (
        <p className="text-xs text-muted-foreground">
          Retries off: each player gets 1 attempt.
        </p>
      )}
    </div>
  );
}
