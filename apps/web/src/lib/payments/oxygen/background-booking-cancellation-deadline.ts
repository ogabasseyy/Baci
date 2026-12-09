import 'server-only';
import { runWithOxygenCallBudget } from './call-budget';
import type { OxygenProvider } from './provider';

const BOOKING_CLEANUP_GRACE_MS = 3_000;

export async function withBookingCancellationDeadline<T>(
  task: () => PromiseLike<T>,
  deadlineMs: number,
  message = 'Oxygen booking cancellation deadline exceeded',
  onTimeout?: () => void
): Promise<T> {
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 0) {
    onTimeout?.();
    throw new Error(message);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error(message));
    }, remainingMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([Promise.resolve(task()), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function bookingCancellationCompletionDeadlineMs(
  deadlineMs: number
): number {
  return Math.min(
    deadlineMs + BOOKING_CLEANUP_GRACE_MS,
    Date.now() + BOOKING_CLEANUP_GRACE_MS
  );
}

export function withBookingCancellationDeadlineProvider(
  source: OxygenProvider,
  deadlineMs: number
): OxygenProvider {
  return {
    environment: source.environment,
    ...(source.responseMetadata
      ? { responseMetadata: () => source.responseMetadata?.() }
      : {}),
    call(operation, input) {
      const controller = new AbortController();
      return withBookingCancellationDeadline(
        () =>
          runWithOxygenCallBudget(
            { deadlineMs, signal: controller.signal },
            () => source.call(operation, input)
          ),
        deadlineMs,
        'Oxygen booking cancellation deadline exceeded',
        () => controller.abort()
      );
    },
  };
}
