import 'server-only';

type Reason = 'deadline' | 'transport' | 'upstream' | 'malformed';
type AttemptedFailure = Readonly<{
  kind: 'temporary-failure';
  phase: 'attempted';
}> &
  (
    | Readonly<{
        reason: 'transport' | 'retryable-upstream';
        retryDelaySeconds: number;
      }>
    | Readonly<{ reason: Exclude<Reason, 'transport'> }>
  );

const DEFAULT_DELAY_SECONDS = 30;
// Matches the existing finish RPC's allowed delay range.
const MAX_DELAY_SECONDS = 86_400;

function parseRetryAfter(hint: string | null): number {
  if (hint === null) return DEFAULT_DELAY_SECONDS;
  if (/^\d+$/.test(hint)) {
    return Math.max(1, Math.min(MAX_DELAY_SECONDS, Number(hint)));
  }

  // Accept only the canonical HTTP-date form, not Date.parse's permissive
  // inputs (numeric fragments, normalized invalid dates, or combined headers).
  if (hint.length !== 29) return DEFAULT_DELAY_SECONDS;
  const timestamp = Date.parse(hint);
  if (new Date(timestamp).toUTCString() !== hint) return DEFAULT_DELAY_SECONDS;
  const delay = Math.ceil((timestamp - Date.now()) / 1000);
  return delay > 0 ? Math.min(MAX_DELAY_SECONDS, delay) : DEFAULT_DELAY_SECONDS;
}

/** Called only after dispatch; a response here has already passed origin checks. */
export function attemptedJumiaPreflightFailure(
  reason: Reason,
  response?: Response
): AttemptedFailure {
  const failure = { kind: 'temporary-failure', phase: 'attempted' } as const;
  if (reason === 'transport') {
    return { ...failure, reason, retryDelaySeconds: DEFAULT_DELAY_SECONDS };
  }
  if (
    reason === 'upstream' &&
    response &&
    (response.status === 429 ||
      (response.status >= 500 && response.status <= 599))
  ) {
    return {
      ...failure,
      reason: 'retryable-upstream',
      retryDelaySeconds: parseRetryAfter(response.headers.get('Retry-After')),
    };
  }
  return { ...failure, reason };
}
