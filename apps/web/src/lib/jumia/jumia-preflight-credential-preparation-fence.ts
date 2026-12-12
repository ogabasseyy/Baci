import 'server-only';
import type { ProofObservationCallerBudget as Budget } from './jumia-preflight-proof-observation-fence';

const MAX_TIMER_MS = 2_147_483_647;

/** The observation-ticket parser has already validated the full UTC timestamp. */
export function ceilJumiaObservationOpenedAt(timestamp: string): number {
  const fraction = /\.(\d{4,6})/.exec(timestamp)?.[1];
  return (
    Date.parse(timestamp) + (/[1-9]/.test(fraction?.slice(3) ?? '') ? 1 : 0)
  );
}

export function createJumiaPreflightCredentialFence(
  { deadline: callerDeadline, signal }: Budget,
  expiresAt: number,
  openedAt = 0,
  canContinue?: () => boolean
) {
  const startMono = performance.now();
  const startWall = Date.now();
  let lastMono = startMono;
  let lastWall = startWall;
  let wallExpiry = expiresAt;
  let deadline = Math.min(callerDeadline, startMono + (expiresAt - startWall));
  let closed =
    !Number.isFinite(callerDeadline) ||
    !(signal instanceof AbortSignal) ||
    !Number.isFinite(startMono) ||
    startMono < 0 ||
    !Number.isSafeInteger(startWall) ||
    startWall < openedAt ||
    !Number.isSafeInteger(expiresAt) ||
    callerDeadline - startMono > MAX_TIMER_MS;

  function remaining(): number {
    if (closed) return 0;
    if (canContinue && canContinue() !== true) {
      closed = true;
      return 0;
    }
    // Read monotonic before wall time so a pause cannot lengthen a deadline.
    const mono = performance.now();
    const wall = Date.now();
    closed =
      signal.aborted ||
      !Number.isFinite(mono) ||
      mono < lastMono ||
      !Number.isSafeInteger(wall) ||
      wall < lastWall ||
      mono >= deadline ||
      wall >= wallExpiry;
    if (closed) return 0;
    lastMono = mono;
    lastWall = wall;
    return Math.min(deadline - mono, wallExpiry - wall);
  }

  const reader = () =>
    Object.freeze({ deadline, signal, isCurrent: () => !!remaining() });
  return {
    remaining,
    cap(expiry: number) {
      if (!Number.isSafeInteger(expiry) || !remaining()) return false;
      wallExpiry = Math.min(wallExpiry, expiry);
      deadline = Math.min(
        deadline,
        startMono + (expiry - startWall),
        lastMono + (expiry - lastWall)
      );
      return !!remaining();
    },
    reader,
    admission: () => (remaining() ? reader() : null),
  };
}

export function isJumiaPreflightAdmissionAllowed(
  admit: () => boolean,
  current: () => boolean
) {
  if (!current()) return false;
  const allowed: unknown = admit();
  if (allowed instanceof Promise) void allowed.catch(() => undefined);
  return allowed === true && current();
}
