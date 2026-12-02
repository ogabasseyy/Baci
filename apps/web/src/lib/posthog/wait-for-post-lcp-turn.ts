export interface PostLcpTurnOptions {
  signal?: AbortSignal;
  useIdleCallback?: boolean;
  idleTimeoutMs?: number;
}

/**
 * Yields after the LCP window settles so multiple post-LCP islands do not
 * import and hydrate in the same frame (preventing a combined LoAF spike).
 * Supports an optional AbortSignal so unmounted callers cancel pending timers
 * cleanly. When `useIdleCallback` is true, yields into a `requestIdleCallback`
 * turn after the stagger delay (bounded by `idleTimeoutMs`).
 */
export function waitForPostLcpTurn(
  delayMs: number,
  options?: PostLcpTurnOptions
): Promise<void> {
  if (typeof window === 'undefined' || options?.signal?.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const signal = options?.signal;
    const useIdleCallback = options?.useIdleCallback ?? false;
    const idleTimeoutMs = options?.idleTimeoutMs ?? 150;
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let idleId: number | undefined;

    const cleanup = () => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      if (idleId !== undefined) {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleId);
        } else {
          clearTimeout(idleId);
        }
        idleId = undefined;
      }
      signal?.removeEventListener('abort', done);
    };

    const done = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };

    const scheduleIdleOrFinish = () => {
      timerId = undefined;
      if (settled) {
        return;
      }
      if (useIdleCallback && typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(done, { timeout: idleTimeoutMs });
        return;
      }
      done();
    };

    signal?.addEventListener('abort', done, { once: true });

    if (delayMs > 0) {
      timerId = setTimeout(scheduleIdleOrFinish, delayMs);
    } else {
      scheduleIdleOrFinish();
    }
  });
}
