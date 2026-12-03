import 'server-only';
import { setTimeout as delay } from 'node:timers/promises';
import type { z } from 'zod';
import {
  getJumiaBaseUrl,
  type JumiaEnvironment,
  TOKEN_REFRESH_BUFFER_MS,
} from './helpers';
import { JumiaApiError } from './jumia-api-error';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightText,
} from './jumia-preflight-bounded-json';
import type { JumiaOrderReadClient } from './orders';
import {
  type JumiaWebOAuthRefreshPorts,
  type JumiaWebOrderCredential,
  refreshJumiaWebOAuthCredential,
} from './web-order-sync-credential';

const REQUEST_TIMEOUT_MS = 30_000;
// Smooth a single job's read burst below the quota's padded 4/1.25s and
// 200/60.25s windows. This is pacing, not admission; every attempt reserves.
const READ_SPACING_MS = 325;
type Send = (url: string, init: RequestInit) => Promise<Response>;

export type JumiaWebOrderSyncTransportPorts = JumiaWebOAuthRefreshPorts & {
  reserveVendorSlot: (options: {
    signal: AbortSignal;
  }) => Promise<{ consume: () => boolean } | null>;
  sendVendorRead: Send;
};

function notAttempted() {
  return new JumiaApiError(
    503,
    'Order read not attempted: admission unavailable or cancelled'
  );
}

function readBudget(jobSignal: AbortSignal) {
  const now = createJumiaDeadlineClock();
  const deadline = now() + REQUEST_TIMEOUT_MS;
  const signal = AbortSignal.any([
    jobSignal,
    AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  ]);
  return {
    signal,
    remaining() {
      const current = now();
      return !signal.aborted && current < deadline ? deadline - current : 0;
    },
  };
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
  const next = url.searchParams.getAll('nextToken');
  if (
    url.searchParams.has('token') ||
    next.length > 1 ||
    (next.length && url.pathname !== '/orders')
  ) {
    throw new JumiaApiError(500, 'Invalid order pagination request');
  }
  // The legacy read helper calls this nextToken; Vendor Center's query
  // parameter is token. Translate only inside the dormant replacement.
  if (next[0] !== undefined) {
    url.searchParams.delete('nextToken');
    url.searchParams.set('token', next[0]);
  }
  return url;
}

function hasConflictingOrderShop(body: unknown, requestedShopId: string) {
  if (
    typeof body !== 'object' ||
    body === null ||
    !('orders' in body) ||
    !Array.isArray(body.orders)
  ) {
    return false;
  }

  // Empty lists carry no shop evidence; one explicit mismatch rejects the page.
  return body.orders.some(
    (order: unknown) =>
      typeof order === 'object' &&
      order !== null &&
      'shopIds' in order &&
      Array.isArray(order.shopIds) &&
      order.shopIds.length > 0 &&
      !order.shopIds.includes(requestedShopId)
  );
}

export function createJumiaWebOrderSyncTransport(
  environment: JumiaEnvironment,
  defaultSignal: AbortSignal,
  ports:
    | JumiaWebOrderSyncTransportPorts
    | Pick<
        JumiaWebOrderSyncTransportPorts,
        'reserveVendorSlot' | 'sendVendorRead'
      >
) {
  const origin = getJumiaBaseUrl(environment);
  let lastReservationAt = Number.NEGATIVE_INFINITY;

  async function sendReadAttempt(
    url: URL,
    token: string,
    { signal, remaining }: ReturnType<typeof readBudget>
  ) {
    if (!remaining()) throw notAttempted();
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
      if (!remaining()) throw notAttempted();
      lastReservationAt = performance.now();
      const permit = await ports.reserveVendorSlot({ signal });
      if (!remaining() || permit?.consume() !== true || !remaining())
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
    initialState: JumiaWebOrderCredential,
    leaseSignal?: AbortSignal
  ): JumiaOrderReadClient => {
    const jobSignal = leaseSignal
      ? AbortSignal.any([defaultSignal, leaseSignal])
      : defaultSignal;
    let credential = initialState;
    function currentToken() {
      const { accessToken } = credential;
      if (!accessToken || !/^[\w.~+/-]+=*$/.test(accessToken)) {
        throw new JumiaApiError(401, 'No valid order read token available');
      }
      return accessToken;
    }

    async function refresh() {
      if (jobSignal.aborted) throw notAttempted();
      if (!('prepareOAuthRefresh' in ports))
        throw new JumiaApiError(503, 'Credential refresh held');
      credential = await refreshJumiaWebOAuthCredential(
        credential,
        jobSignal,
        ports
      );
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
          !(credential.tokenExpiresAt > Date.now() + TOKEN_REFRESH_BUFFER_MS)
        ) {
          await refresh();
        }
        let budget = readBudget(jobSignal);
        let response = await sendReadAttempt(url, currentToken(), budget);
        if (response.status === 401 && budget.remaining()) {
          discardJumiaPreflightBody(response.body);
          await refresh();
          budget = readBudget(jobSignal);
          response = await sendReadAttempt(url, currentToken(), budget);
        }
        if (response.status !== 200) {
          discardJumiaPreflightBody(response.body);
          throw new JumiaApiError(
            response.status,
            'Order read failed after dispatch'
          );
        }
        // A range or non-JSON response cannot establish a full listing or item set.
        if (
          response.headers.has('content-range') ||
          response.headers
            .get('content-type')
            ?.split(';')[0]
            ?.trim()
            .toLowerCase() !== 'application/json'
        ) {
          discardJumiaPreflightBody(response.body);
          throw new JumiaApiError(502, 'Invalid order read response');
        }
        try {
          const raw = await readBoundedJumiaPreflightText(
            response,
            budget.signal,
            budget.remaining
          );
          if (raw.kind !== 'read' || !budget.remaining())
            throw new Error('Incomplete order response');
          const decoded = parseBoundedUniqueJumiaJson(raw.text);
          if (!decoded || !budget.remaining())
            throw new Error('Unverified order response');
          const { body } = decoded;
          if (
            url.pathname === '/orders' &&
            (typeof body !== 'object' ||
              body === null ||
              !Object.hasOwn(body, 'nextToken'))
          )
            throw new Error('Order listing is missing continuation evidence');
          if (
            url.pathname === '/orders/items' &&
            (typeof body !== 'object' ||
              body === null ||
              !('orderId' in body) ||
              body.orderId !== url.searchParams.get('orderId'))
          )
            throw new Error('Order item response does not match request');
          const parsed = schema.safeParse(body);
          const requestedShopId =
            url.pathname === '/orders' ? url.searchParams.get('shopId') : null;
          if (
            parsed.success &&
            (!requestedShopId ||
              !hasConflictingOrderShop(body, requestedShopId)) &&
            budget.remaining()
          ) {
            return parsed.data;
          }
        } catch {
          // Never attach untrusted response details to the logged error.
        }
        throw new JumiaApiError(502, 'Invalid order read response');
      },
    };
  };
}
