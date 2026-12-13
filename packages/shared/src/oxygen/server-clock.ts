const SERVER_CLOCK_NOTIFY_THRESHOLD_MS = 2_000;

interface HeaderReadableResponse {
  headers?: {
    get?: (name: string) => string | null;
  } | null;
}

let serverClockOffsetMs = 0;
const listeners = new Set<() => void>();

function notifyClockListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Calibrates the client's Oxygen clock offset (`serverTimeMs - localNowMs`)
 * from a server-originated UTC timestamp so short-lived selfie JWT expiry
 * checks stay accurate even when a customer's device clock or timezone is wrong.
 */
export function syncOxygenServerClock(
  serverTimeMs: number,
  localNowMs = Date.now()
): void {
  if (
    !Number.isFinite(serverTimeMs) ||
    serverTimeMs <= 0 ||
    !Number.isFinite(localNowMs)
  ) {
    return;
  }

  const rawOffsetMs = serverTimeMs - localNowMs;
  const targetOffsetMs =
    Math.abs(rawOffsetMs) < SERVER_CLOCK_NOTIFY_THRESHOLD_MS ? 0 : rawOffsetMs;

  if (
    targetOffsetMs === serverClockOffsetMs ||
    (targetOffsetMs !== 0 &&
      Math.abs(targetOffsetMs - serverClockOffsetMs) <
        SERVER_CLOCK_NOTIFY_THRESHOLD_MS)
  ) {
    return;
  }

  serverClockOffsetMs = targetOffsetMs;
  notifyClockListeners();
}

export function syncOxygenServerClockFromHeader(
  dateHeader: string | null | undefined,
  localNowMs = Date.now()
): void {
  if (!dateHeader) {
    return;
  }
  const parsed = Date.parse(dateHeader);
  if (Number.isFinite(parsed)) {
    syncOxygenServerClock(parsed, localNowMs);
  }
}

export function syncOxygenServerClockFromResponse(
  response: HeaderReadableResponse | null | undefined,
  localNowMs = Date.now()
): void {
  syncOxygenServerClockFromHeader(response?.headers?.get?.('date'), localNowMs);
}

export function getOxygenServerClockOffset(): number {
  return serverClockOffsetMs;
}

export function oxygenServerNow(localNowMs = Date.now()): number {
  return localNowMs + serverClockOffsetMs;
}

export function subscribeOxygenServerClock(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetOxygenServerClock(): void {
  if (serverClockOffsetMs === 0) {
    return;
  }
  serverClockOffsetMs = 0;
  notifyClockListeners();
}
