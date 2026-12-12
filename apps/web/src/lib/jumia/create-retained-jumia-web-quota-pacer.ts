import 'server-only';

const SHORT_WINDOW_MS = 1_250;
const SHORT_WINDOW_LIMIT = 4;
// 60,250ms fits in 49 such windows: at most 196 local turns, below the
// shared 200/60,250ms cap. The quota RPC still enforces both globally.

function waitForSlot(signal: AbortSignal, delay: number): Promise<void> {
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', wake);
      resolve();
    };
    const timer = setTimeout(wake, delay);
    signal.addEventListener('abort', wake, { once: true });
  });
}

/** Request-local pacing only; a turn is not authorization to send to Jumia. */
export function createRetainedJumiaWebQuotaPacer() {
  const settledAt: number[] = [];
  let inFlight = 0;

  return async (
    signal: AbortSignal,
    remaining: (now: number) => number
  ): Promise<(() => void) | null> => {
    while (!signal.aborted) {
      const now = performance.now();
      const budget = remaining(now);
      if (!Number.isFinite(now) || !(budget > 0)) return null;
      const oldest = settledAt.at(inFlight - SHORT_WINDOW_LIMIT);
      const delay = Math.ceil(
        inFlight >= SHORT_WINDOW_LIMIT
          ? SHORT_WINDOW_MS
          : (oldest ?? Number.NEGATIVE_INFINITY) + SHORT_WINDOW_MS - now
      );
      if (delay <= 0) {
        // No await between checking capacity and taking a local turn.
        inFlight++;
        let settled = false;
        return () => {
          if (settled) return;
          settled = true;
          inFlight--;
          // The RPC may have admitted later than we started it. Age out
          // from settlement, even if the result was denied or ambiguous.
          settledAt.push(performance.now());
          if (settledAt.length > SHORT_WINDOW_LIMIT) settledAt.shift();
        };
      }
      if (delay >= budget) return null;
      await waitForSlot(signal, delay);
    }
    return null;
  };
}
