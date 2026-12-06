import type {
  CartCommand,
  CartInputLine,
  CartSnapshot,
} from '@baci/shared/cart';

import {
  AttemptAdmissionDenied,
  type AttemptPolicy,
} from '@/lib/api-attempt-policy';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  CART_PROBE_REQUEST_HEADER,
  CART_PROBE_STATE_BOOTSTRAP,
  CART_PROBE_STATE_HEADER,
  CART_PROBE_VERSION_V2,
} from '@/lib/cart/probe-protocol';
import { writeCartSessionHint } from './cart-session-hint';
import {
  isCartSessionRetiring,
  runBoundedCartSessionWrite,
} from './cart-session-write-fence';
import { cartClientCredentialHeaders } from './client-credential';
import {
  clearCartDeviceSessionActive,
  ensureCartDeviceRevocationCleared,
  isCartDeviceRevocationPending,
  markCartDeviceSessionActive,
} from './shared-cart-session-revoke-client';

export * from './shared-cart-client-support';

import {
  cartRoute,
  failureOf,
  isSnapshot,
  readBody,
  type SharedCartFetchResult,
  type SharedCartMutationResult,
  UNAVAILABLE_FETCH,
  warningsOf,
} from './shared-cart-client-support';

/** Reads the authorized snapshot for the cookie session. */
export function fetchSharedCartSnapshot(
  signal?: AbortSignal,
  merchantSlug?: string | null
): Promise<SharedCartFetchResult> {
  return runBoundedCartSessionWrite(
    merchantSlug,
    UNAVAILABLE_FETCH,
    (requestSignal) => requestSharedCartSnapshot(requestSignal, merchantSlug),
    signal,
    isCartDeviceRevocationPending(merchantSlug)
      ? (requestSignal) =>
          ensureCartDeviceRevocationCleared(merchantSlug, requestSignal)
      : undefined
  );
}

async function requestSharedCartSnapshot(
  signal?: AbortSignal,
  merchantSlug?: string | null
): Promise<SharedCartFetchResult> {
  if (isCartSessionRetiring(merchantSlug)) return UNAVAILABLE_FETCH;
  if (isCartDeviceRevocationPending(merchantSlug)) {
    return UNAVAILABLE_FETCH;
  }
  let response: Response;
  try {
    response = await fetch(cartRoute('/api/storefront/cart', merchantSlug), {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        [CART_PROBE_REQUEST_HEADER]: CART_PROBE_VERSION_V2,
        ...cartClientCredentialHeaders(merchantSlug),
      },
      method: 'GET',
      signal,
    });
  } catch {
    return UNAVAILABLE_FETCH;
  }
  if (response.status === 204) {
    const probeState = response.headers
      .get(CART_PROBE_STATE_HEADER)
      ?.trim()
      .toLowerCase();
    return {
      ok: false,
      code:
        probeState === CART_PROBE_STATE_BOOTSTRAP
          ? 'not_found'
          : 'unauthorized',
      snapshot: null,
      retryable: false,
    };
  }
  const body = await readBody(response);
  if (response.ok && body && isSnapshot(body.cart)) {
    return {
      ok: true,
      snapshot: body.cart as CartSnapshot,
      warnings: warningsOf(body),
    };
  }
  if (response.ok) return UNAVAILABLE_FETCH;
  return failureOf(body, response.status);
}

export { bootstrapSharedCart } from './shared-cart-bootstrap-client';

export interface CreateSharedCartInput {
  operationId: string;
  lines?: CartInputLine[];
  currency?: string;
}

export function createSharedCart(
  input: CreateSharedCartInput,
  merchantSlug?: string | null
): Promise<SharedCartMutationResult> {
  return runBoundedCartSessionWrite(
    merchantSlug,
    UNAVAILABLE_FETCH,
    (signal) => requestCreateSharedCart(input, merchantSlug, signal),
    undefined,
    isCartDeviceRevocationPending(merchantSlug)
      ? (signal) => ensureCartDeviceRevocationCleared(merchantSlug, signal)
      : undefined
  );
}

async function requestCreateSharedCart(
  input: CreateSharedCartInput,
  merchantSlug?: string | null,
  signal?: AbortSignal
): Promise<SharedCartMutationResult> {
  if (isCartDeviceRevocationPending(merchantSlug)) {
    return UNAVAILABLE_FETCH;
  }
  let response: Response;
  try {
    response = await fetchWithCsrf(
      cartRoute('/api/storefront/cart', merchantSlug),
      {
        body: JSON.stringify({
          ...(input.currency ? { currency: input.currency } : {}),
          ...(input.lines ? { lines: input.lines } : {}),
          operationId: input.operationId,
        }),
        headers: {
          'Content-Type': 'application/json',
          ...cartClientCredentialHeaders(merchantSlug),
        },
        method: 'POST',
        signal,
      }
    );
  } catch {
    return UNAVAILABLE_FETCH;
  }
  const body = await readBody(response);
  if (response.ok && body && isSnapshot(body.cart)) {
    const cart = body.cart as CartSnapshot;
    const isActive = cart.state === 'active' && cart.lines.length > 0;
    writeCartSessionHint(cart.merchantId, isActive ? '1' : '0');
    if (merchantSlug) {
      if (isActive) {
        markCartDeviceSessionActive(merchantSlug);
      } else {
        clearCartDeviceSessionActive(merchantSlug);
      }
    }
    return {
      ok: true,
      replayed: body.replayed === true,
      snapshot: cart,
      warnings: warningsOf(body),
    };
  }
  if (response.ok) return UNAVAILABLE_FETCH;
  return failureOf(body, response.status);
}

export interface SendSharedCartCommandInput {
  operationId: string;
  expectedVersion: number;
  command: CartCommand;
}

export function sendSharedCartCommand(
  input: SendSharedCartCommandInput,
  merchantSlug?: string | null,
  policy?: AttemptPolicy<string>
): Promise<SharedCartMutationResult> {
  return runBoundedCartSessionWrite(
    merchantSlug,
    UNAVAILABLE_FETCH,
    (signal) => requestSharedCartCommand(input, merchantSlug, signal, policy),
    undefined,
    isCartDeviceRevocationPending(merchantSlug)
      ? (signal) => ensureCartDeviceRevocationCleared(merchantSlug, signal)
      : undefined
  );
}

async function requestSharedCartCommand(
  input: SendSharedCartCommandInput,
  merchantSlug?: string | null,
  signal?: AbortSignal,
  policy?: AttemptPolicy<string>
): Promise<SharedCartMutationResult> {
  if (isCartSessionRetiring(merchantSlug)) return UNAVAILABLE_FETCH;
  if (isCartDeviceRevocationPending(merchantSlug)) {
    return UNAVAILABLE_FETCH;
  }
  let response: Response;
  try {
    const url = cartRoute('/api/storefront/cart/commands', merchantSlug);
    const options: RequestInit = {
      signal,
      body: JSON.stringify({
        command: input.command,
        expectedVersion: input.expectedVersion,
        operationId: input.operationId,
      }),
      headers: {
        'Content-Type': 'application/json',
        ...cartClientCredentialHeaders(merchantSlug),
      },
      method: 'POST',
    };
    response = await (policy
      ? fetchWithCsrf(url, options, policy)
      : fetchWithCsrf(url, options));
  } catch (error) {
    if (policy && error instanceof AttemptAdmissionDenied)
      return {
        ok: false,
        code: 'unauthorized',
        snapshot: null,
        retryable: false,
        admissionDenied: true,
        denialCode: error.code,
        attempted: error.attempted,
        priorOutcome: error.priorOutcome,
      };
    return UNAVAILABLE_FETCH;
  }
  const body = await readBody(response);
  if (response.ok && body && isSnapshot(body.cart)) {
    const cart = body.cart as CartSnapshot;
    const isActive = cart.state === 'active' && cart.lines.length > 0;
    writeCartSessionHint(cart.merchantId, isActive ? '1' : '0');
    if (merchantSlug) {
      if (isActive) {
        markCartDeviceSessionActive(merchantSlug);
      } else {
        clearCartDeviceSessionActive(merchantSlug);
      }
    }
    return {
      ok: true,
      replayed: body.replayed === true,
      snapshot: cart,
      warnings: warningsOf(body),
    };
  }
  if (response.ok) return UNAVAILABLE_FETCH;
  return failureOf(body, response.status);
}

export * from './shared-cart-products';
