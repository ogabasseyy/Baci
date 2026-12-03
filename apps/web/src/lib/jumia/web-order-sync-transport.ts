import 'server-only';
import { setTimeout as delay } from 'node:timers/promises';
import type { z } from 'zod';
import {
  getJumiaBaseUrl,
  type JumiaEnvironment,
  TOKEN_REFRESH_BUFFER_MS,
} from './helpers';
import { JumiaApiError } from './jumia-api-error';
import {
  type JumiaClientTokenPersistenceState,
  refreshJumiaClientAccessToken,
} from './jumia-client-token-persistence';
import { waitForJumiaRequestSlot } from './jumia-rate-limiter';
import type { JumiaOrderReadClient } from './orders';

const REQUEST_TIMEOUT_MS = 30_000;
// Smooth a single job's read burst below the quota's padded 4/1.25s and
// 200/60.25s windows. This is pacing, not admission; every attempt reserves.
const READ_SPACING_MS = 325;
type Send = (url: string, init: RequestInit) => Promise<Response>;

export type JumiaWebOrderSyncTransportPorts = {
  reserveVendorSlot: (options: {
    signal: AbortSignal;
  }) => Promise<{ consume: () => boolean } | null>;
  sendVendorRead: Send;
  sendTokenRefresh: Send;
};

function notAttempted() {
  return new JumiaApiError(
    503,
    'Order read not attempted: admission unavailable or cancelled'
  );
}

function discard(response: Response) {
  void response.body?.cancel().catch(() => undefined);
}

function orderUrl(origin: string, path: string): URL {
  const url = new URL(path, origin);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hash ||
    !(url.pathname === '/orders' || url.pathname === '/orders/items')
  ) {
    throw new JumiaApiError(500, 'Unsupported order read');
  }
  return url;
}

export function createJumiaWebOrderSyncTransport(
  environment: JumiaEnvironment,
  jobSignal: AbortSignal,
  ports: JumiaWebOrderSyncTransportPorts
) {
  const origin = getJumiaBaseUrl(environment);
  const tokenUrl = `${origin}/token`;
  let lastReservationAt = Number.NEGATIVE_INFINITY;

  async function sendReadAttempt(url: URL, token: string, signal: AbortSignal) {
    if (signal.aborted) throw notAttempted();
    const requestUrl = url.href;
    const init: RequestInit = {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal,
    };
    try {
      const waitMs = Math.ceil(
        READ_SPACING_MS - (performance.now() - lastReservationAt)
      );
      if (waitMs > 0) await delay(waitMs, undefined, { signal });
      if (signal.aborted) throw notAttempted();
      lastReservationAt = performance.now();
      const permit = await ports.reserveVendorSlot({ signal });
      if (signal.aborted || permit?.consume() !== true || signal.aborted)
        throw notAttempted();
    } catch {
      throw notAttempted();
    }
    // Preparation, allocation and async pacing all precede permit consumption.
    // Never retry a wire error or a redirect.
    try {
      return await ports.sendVendorRead(requestUrl, init);
    } catch {
      throw new JumiaApiError(502, 'Order read failed after dispatch');
    }
  }

  return (
    initialState: Omit<JumiaClientTokenPersistenceState, 'apiBase'>
  ): JumiaOrderReadClient => {
    let credential = { ...initialState, apiBase: origin };
    function currentToken() {
      const { accessToken } = credential;
      if (!accessToken || !/^[\w.~+/-]+=*$/.test(accessToken)) {
        throw new JumiaApiError(401, 'No valid order read token available');
      }
      return accessToken;
    }

    async function refresh() {
      if (jobSignal.aborted) throw notAttempted();
      try {
        const updates = await refreshJumiaClientAccessToken(
          credential,
          async (url, init) => {
            // The auth-only port cannot send a vendor operation or follow a redirect.
            if (url !== tokenUrl || init.method !== 'POST' || !init.signal) {
              throw new JumiaApiError(500, 'Unsupported auth request');
            }
            const signal = AbortSignal.any([init.signal, jobSignal]);
            if (signal.aborted) throw notAttempted();
            await waitForJumiaRequestSlot(
              `web-order-sync-token:${credential.merchantId}`
            );
            if (signal.aborted) throw notAttempted();
            return ports.sendTokenRefresh(tokenUrl, {
              ...init,
              signal,
              redirect: 'error',
              cache: 'no-store',
            });
          }
        );
        credential = { ...credential, ...updates };
      } catch (error) {
        // Do not forward provider payloads, tokens, or persistence error details.
        if (jobSignal.aborted) throw notAttempted();
        if (error instanceof JumiaApiError)
          throw new JumiaApiError(
            error.status,
            'Order sync token refresh failed'
          );
        throw new JumiaApiError(502, 'Order sync token refresh failed');
      }
    }

    return {
      async request<TSchema extends z.ZodType>(
        method: 'GET',
        path: string,
        schema: TSchema
      ) {
        if (method !== 'GET')
          throw new JumiaApiError(500, 'Unsupported order read');
        if (jobSignal.aborted) throw notAttempted();
        const url = orderUrl(origin, path);
        if (
          !credential.accessToken ||
          !credential.tokenExpiresAt ||
          !(
            credential.tokenExpiresAt.getTime() >
            Date.now() + TOKEN_REFRESH_BUFFER_MS
          )
        ) {
          await refresh();
        }
        const requestSignal = () =>
          AbortSignal.any([jobSignal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
        let signal = requestSignal();
        let response = await sendReadAttempt(url, currentToken(), signal);
        if (response.status === 401) {
          discard(response);
          await refresh();
          signal = requestSignal();
          response = await sendReadAttempt(url, currentToken(), signal);
        }
        if (!response.ok || signal.aborted) {
          discard(response);
          throw new JumiaApiError(
            response.status,
            'Order read failed after dispatch'
          );
        }
        try {
          const body: unknown = await response.json();
          if (signal.aborted) throw new Error('Order read timed out');
          if (
            url.pathname === '/orders/items' &&
            (typeof body !== 'object' ||
              body === null ||
              !('orderId' in body) ||
              body.orderId !== url.searchParams.get('orderId'))
          )
            throw new Error('Order item response does not match request');
          const parsed = schema.safeParse(body);
          if (parsed.success) return parsed.data;
        } catch {
          // Never attach untrusted response details to the logged error.
        }
        throw new JumiaApiError(502, 'Invalid order read response');
      },
    };
  };
}
