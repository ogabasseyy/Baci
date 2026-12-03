import 'server-only';
import { randomUUID } from 'node:crypto';
import { createScopedClient } from '@/lib/supabase/scoped';
import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';

const MAX_RESERVATION_MS = 250;
const TOKEN_TTL_SECONDS = 15;

type ReservationOptions = {
  /** Absolute local performance.now() deadline, in milliseconds. */
  deadline?: number;
  signal?: AbortSignal;
};

type JumiaRequestPermit = {
  /** Call immediately before dispatching one request, with no intervening await. */
  consume: () => boolean;
};

function isGrant(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    !Array.isArray(data) &&
    Object.keys(data).length === 1 &&
    Object.hasOwn(data, 'granted') &&
    'granted' in data &&
    data.granted === true
  );
}

/** Reserves once. A denial (including a timeout) is not a refund or a retry. */
export async function reserveJumiaRequestSlot(
  options: ReservationOptions = {}
): Promise<JumiaRequestPermit | null> {
  try {
    const { deadline: callerDeadline, signal: callerSignal } = options;
    let lastNow = performance.now();
    const limit = lastNow + MAX_RESERVATION_MS;
    if (
      !Number.isFinite(lastNow) ||
      lastNow < 0 ||
      !Number.isFinite(limit) ||
      (callerDeadline !== undefined && !Number.isFinite(callerDeadline))
    ) {
      return null;
    }
    const deadline = Math.min(limit, callerDeadline ?? limit);
    const remaining = () => {
      const now = performance.now();
      if (
        callerSignal?.aborted ||
        !Number.isFinite(now) ||
        now < lastNow ||
        now >= deadline
      ) {
        return 0;
      }
      lastNow = now;
      return deadline - now;
    };

    if (!remaining()) return null;
    const issuedAt = Math.floor(Date.now() / 1_000);
    if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) return null;
    const token = signScopedSupabaseJwt({
      aud: 'authenticated',
      iat: issuedAt,
      exp: issuedAt + TOKEN_TTL_SECONDS,
      jti: randomUUID(),
      jumia_quota_context: 'server-quota-reserve',
      role: 'jumia_quota_reserver',
    });
    if (!remaining()) return null;

    const timeout = new AbortController();
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeout.signal])
      : timeout.signal;
    const request = createScopedClient(token)
      .rpc('reserve_jumia_request_slot')
      .retry(false)
      .abortSignal(signal);
    const budget = remaining();
    if (!budget || signal.aborted) return null;

    let onAbort: () => void = () => undefined;
    const aborted = new Promise<null>((resolve) => {
      onAbort = () => resolve(null);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const timer = setTimeout(() => timeout.abort(), budget);
    try {
      const reply = await Promise.race([request, aborted]);
      if (
        signal.aborted ||
        reply?.error !== null ||
        !isGrant(reply.data) ||
        !remaining()
      ) {
        return null;
      }

      let consumed = false;
      return {
        consume: () => {
          if (consumed) return false;
          consumed = true;
          try {
            return remaining() > 0;
          } catch {
            return false;
          }
        },
      };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  } catch {
    return null;
  }
}
