import 'server-only';
import { randomUUID } from 'node:crypto';
import { getSupabaseUrl } from '@/env';
import { createScopedClient } from '@/lib/supabase/scoped';
import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const MAX_RESERVATION_MS = 250;
const TOKEN_TTL_SECONDS = 15;

type ReservationOptions = {
  /** Absolute local performance.now() deadline, in milliseconds. */
  deadline?: number;
  signal?: AbortSignal;
  /** Trusted synchronous scope fence, checked again at the actual SDK wire. */
  isCurrent?: () => boolean;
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
    const {
      deadline: callerDeadline,
      signal: callerSignal,
      isCurrent,
    } = options;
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
    const timeout = new AbortController();
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeout.signal])
      : timeout.signal;
    const clockBudget = () => {
      const now = performance.now();
      if (
        signal.aborted ||
        !Number.isFinite(now) ||
        now < lastNow ||
        now >= deadline
      ) {
        return 0;
      }
      lastNow = now;
      return deadline - now;
    };
    const remaining = () => {
      try {
        if (
          clockBudget() &&
          (isCurrent === undefined || isCurrent() === true)
        ) {
          const budget = clockBudget();
          if (budget) return budget;
        }
      } catch {
        // A scope that cannot confirm liveness is closed.
      }
      timeout.abort();
      return 0;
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

    const base = new URL(getSupabaseUrl().trim());
    if (
      base.protocol !== 'https:' ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      return null;
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    const target = new URL('rest/v1/rpc/reserve_jumia_request_slot', base).href;

    // The SDK awaits auth before it invokes fetch. Recheck the caller's fence
    // immediately before this one wire attempt; fetch can also replay 421s
    // below the SDK retry flag, so do not use it to send the reservation.
    let attempted = false;
    const guardedFetch: typeof globalThis.fetch = async (input, init) => {
      if (
        attempted ||
        input !== target ||
        init?.method !== 'POST' ||
        init.body !== '{}' ||
        init.signal !== signal ||
        !remaining()
      ) {
        timeout.abort();
        throw new Error('Quota reservation closed');
      }
      attempted = true;
      const response = await sendJumiaSingleHttpsAttempt(target, {
        method: 'POST',
        headers: init.headers,
        body: '{}',
        cache: 'no-store',
        signal,
        redirect: 'error',
      });
      if (response.status !== 200) {
        discardJumiaPreflightBody(response.body);
        throw new Error('Quota reservation unavailable');
      }
      const result = await readBoundedJumiaPreflightJson(
        response,
        signal,
        remaining
      );
      if (result.kind !== 'json')
        throw new Error('Quota reservation unavailable');
      return Response.json(result.body);
    };
    if (!remaining()) return null;
    const request = createScopedClient(token, guardedFetch)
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
    const timer = setTimeout(() => timeout.abort(), Math.ceil(budget));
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
