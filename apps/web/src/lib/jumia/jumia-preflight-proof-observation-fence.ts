import 'server-only';

import type { JumiaPreflightObservationTicket } from './jumia-preflight-observation-ticket';

export type ProofObservationCallerBudget = Readonly<{
  deadline: number;
  signal: AbortSignal;
}>;
export type ProofObservationPortBudget = ProofObservationCallerBudget &
  Readonly<{
    /** Recheck before dispatch after async work performed inside a port. */
    isCurrent: () => boolean;
  }>;

const MAX_TIMER_MS = 2_147_483_647;
const OBSERVATION_WINDOW_MS = 30_000;
const STOPPED = Symbol();

export function createJumiaPreflightProofObservationFence({
  deadline: callerDeadline,
  signal: caller,
}: ProofObservationCallerBudget) {
  if (!(caller instanceof AbortSignal) || !Number.isFinite(callerDeadline))
    return null;

  const timeout = new AbortController();
  const signal = AbortSignal.any([caller, timeout.signal]);
  let lastMono = -1;
  let lastWall = -1;
  let deadline = callerDeadline;
  let wallExpiry = Number.POSITIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function remaining(): number {
    // Sample monotonic first: a pause between readings cannot add time
    // when translating the database wall expiry to the local clock.
    const mono = performance.now();
    const wall = Date.now();
    if (
      signal.aborted ||
      !Number.isFinite(mono) ||
      mono < 0 ||
      mono < lastMono ||
      !Number.isSafeInteger(wall) ||
      wall < 0 ||
      wall < lastWall ||
      mono >= deadline ||
      deadline - mono > MAX_TIMER_MS ||
      wall >= wallExpiry
    ) {
      timeout.abort();
      return 0;
    }
    lastMono = mono;
    lastWall = wall;
    return Math.min(deadline - mono, wallExpiry - wall);
  }

  function renewTimer(): boolean {
    clearTimeout(timer);
    const delay = remaining();
    if (!delay) return false;
    timer = setTimeout(() => timeout.abort(), Math.ceil(delay));
    return true;
  }

  if (!renewTimer()) return null;
  const interrupted = Promise.withResolvers<typeof STOPPED>();
  const onAbort = () => interrupted.resolve(STOPPED);
  signal.addEventListener('abort', onAbort, { once: true });
  const isCurrent = () => remaining() > 0;

  return {
    stopped: STOPPED,
    signal,
    startObservationWindow() {
      if (!isCurrent()) return false;
      deadline = Math.min(deadline, lastMono + OBSERVATION_WINDOW_MS);
      wallExpiry = lastWall + OBSERVATION_WINDOW_MS;
      return renewTimer();
    },
    pinTicket(ticket: JumiaPreflightObservationTicket) {
      if (!isCurrent()) return false;
      // Date.parse floors SQL's sub-millisecond precision. Floor expiry to
      // retire early; round openedAt up so future tickets do not become live.
      const fraction = /\.(\d{4,6})/.exec(ticket.openedAt)?.[1];
      const opened =
        Date.parse(ticket.openedAt) +
        (/[1-9]/.test(fraction?.slice(3) ?? '') ? 1 : 0);
      const expires = Date.parse(ticket.expiresAt);
      if (
        !Number.isFinite(opened) ||
        !Number.isFinite(expires) ||
        lastWall < opened
      ) {
        return false;
      }
      wallExpiry = Math.min(wallExpiry, expires);
      deadline = Math.min(deadline, lastMono + (expires - lastWall));
      return renewTimer();
    },
    async invoke<T>(
      port: (budget: ProofObservationPortBudget) => Promise<T>
    ): Promise<T | typeof STOPPED> {
      if (!isCurrent()) return STOPPED;
      const pending = port(Object.freeze({ deadline, signal, isCurrent }));
      const result = await Promise.race([pending, interrupted.promise]);
      return isCurrent() ? result : STOPPED;
    },
    close() {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      timeout.abort();
    },
  } as const;
}
