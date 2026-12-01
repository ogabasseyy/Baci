import type {
  BridgeResult,
  CartBridgeResult,
  PublicCart,
} from '@baci/shared/experience';
import { createEdgeCheckoutActions } from './edge-cart-checkout';
import {
  buildCartLineItem,
  createEdgeCartHttpTransport,
  type EdgeAddInput,
  emptyPublicCart,
  isRebootstrapTrigger,
  mapServerCartErrorCode,
  normalizeEdgeApiOrigin,
  staleCartError,
} from './edge-cart-http';
import {
  type PendingCartMutation,
  reconcilePendingCartMutation,
} from './edge-cart-reconcile';
import {
  clearEdgeCartSession,
  generateEdgeUuid,
  normalizeMerchantSlug,
  readEdgeCartSession,
  type StorageLike,
} from './edge-cart-storage';

export interface EdgeCartClientOptions {
  merchantSlug: string;
  apiOrigin?: string;
  rootDomain?: string;
  defaultCurrency?: string;
  timeoutMs?: number;
  storage?: StorageLike;
  fetchImpl?: typeof fetch;
  now?: () => number;
  navigate?: (trustedHandoffUrl: string) => void;
}

export interface EdgeCartClient {
  readPublic(): Promise<BridgeResult<PublicCart>>;
  reconcile(operationId: string): Promise<CartBridgeResult>;
  add(input: EdgeAddInput): Promise<CartBridgeResult>;
  remove(lineId: string): Promise<CartBridgeResult>;
  setQuantity(lineId: string, quantity: number): Promise<CartBridgeResult>;
  prepareCheckout(): Promise<BridgeResult<{ ready: boolean }>>;
  openCheckout(): Promise<
    BridgeResult<{ presented: boolean; continueUrl: string; handoffId: string }>
  >;
}

/**
 * Cookieless (`credentials: 'omit'`) Bearer `cp1` cart client for custom edge
 * storefronts (`*.mybaci.store`, `*.baci-preview.com`, and merchant domains).
 * Implements 7-day rolling `localStorage` persistence, Safari ITP auto-rebootstrap,
 * CGNAT `x-baci-client-credential` headers, and trusted `usebaci.com/cart#handoff` redirect.
 */
export function createEdgeCartClient(
  options: EdgeCartClientOptions
): EdgeCartClient {
  const merchantSlug = normalizeMerchantSlug(options.merchantSlug);
  const apiOrigin = normalizeEdgeApiOrigin(
    options.apiOrigin ?? 'https://api.usebaci.com'
  );
  const rootDomain = options.rootDomain ?? 'usebaci.com';
  const defaultCurrency = (options.defaultCurrency ?? 'NGN').toUpperCase();
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 10_000);
  const fetchFn = options.fetchImpl ?? fetch;
  const nowFn = options.now ?? Date.now;
  const navigateFn =
    options.navigate ??
    ((url: string) => {
      if (typeof window !== 'undefined') window.location?.assign(url);
    });
  const { requestJson, bootstrapSession, persistServerCart } =
    createEdgeCartHttpTransport({
      apiOrigin,
      merchantSlug,
      defaultCurrency,
      timeoutMs,
      fetchFn,
      nowFn,
      storage: options.storage,
    });

  let queue: Promise<unknown> = Promise.resolve();
  let pendingMutation: PendingCartMutation | null = null;

  const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const createFreshCartWithLine = async (
    input: EdgeAddInput,
    operationId: string,
    allowRebootstrap: boolean
  ): Promise<CartBridgeResult> => {
    let current = readEdgeCartSession(merchantSlug, nowFn(), options.storage);
    if (current?.scope !== 'bootstrap') current = await bootstrapSession();
    if (!current) {
      return {
        status: 'error',
        code: 'CART_ENROLLMENT_REQUIRED',
        message: 'Could not bootstrap anonymous cart session',
      };
    }
    const res = await requestJson(
      `/api/storefront/cart?merchantSlug=${encodeURIComponent(merchantSlug)}`,
      {
        method: 'POST',
        token: current.token,
        body: {
          currency: defaultCurrency,
          operationId,
          lines: [{ item: buildCartLineItem(input), quantity: input.quantity }],
        },
      }
    );
    if (!res.ok) {
      const code =
        typeof res.data.code === 'string' ? res.data.code : undefined;
      if (
        allowRebootstrap &&
        !res.data.cart &&
        isRebootstrapTrigger(res.status, code)
      ) {
        clearEdgeCartSession(merchantSlug, options.storage);
        return createFreshCartWithLine(input, operationId, false);
      }
      if (res.timedOut || res.status === 0 || res.status >= 500) {
        pendingMutation = {
          kind: 'create',
          operationId,
          bootstrapToken: current.token,
          input,
        };
        return { status: 'indeterminate', operationId };
      }
      if (pendingMutation?.operationId === operationId) pendingMutation = null;
      return {
        status: 'error',
        code: res.status === 429 ? 'QUOTA_EXCEEDED' : 'INVALID_REQUEST',
        message:
          typeof res.data.message === 'string'
            ? res.data.message
            : 'Failed to create cart',
      };
    }
    const mapped = persistServerCart(current.token, res.data);
    if (!mapped) return staleCartError('Malformed cart create response');
    pendingMutation = null;
    return { status: 'ok', value: mapped };
  };

  const readPublicUnlocked = async (): Promise<BridgeResult<PublicCart>> => {
    const stored = readEdgeCartSession(merchantSlug, nowFn(), options.storage);
    if (stored?.scope !== 'session') {
      return { status: 'ok', value: emptyPublicCart(defaultCurrency) };
    }
    const res = await requestJson(
      `/api/storefront/cart?merchantSlug=${encodeURIComponent(merchantSlug)}`,
      { method: 'GET', token: stored.token }
    );
    if (!res.ok) {
      const code =
        typeof res.data.code === 'string' ? res.data.code : undefined;
      if (!res.data.cart && isRebootstrapTrigger(res.status, code)) {
        clearEdgeCartSession(merchantSlug, options.storage);
        return { status: 'ok', value: emptyPublicCart(defaultCurrency) };
      }
      return {
        status: 'error',
        code: res.status === 429 ? 'QUOTA_EXCEEDED' : 'SNAPSHOT_STALE',
        message: 'Could not read cart snapshot',
      };
    }
    const mapped = persistServerCart(stored.token, res.data);
    return mapped
      ? { status: 'ok', value: mapped }
      : staleCartError('Malformed cart snapshot');
  };

  const runSessionCommand = async (
    command: Record<string, unknown>,
    fallbackAdd?: EdgeAddInput,
    replayOperationId?: string,
    replayExpectedVersion?: number
  ): Promise<CartBridgeResult> => {
    const operationId = replayOperationId ?? generateEdgeUuid();
    const clearPending = () => {
      if (pendingMutation?.operationId === operationId) pendingMutation = null;
    };
    const stored = readEdgeCartSession(merchantSlug, nowFn(), options.storage);
    if (stored?.scope !== 'session') {
      if (replayOperationId) {
        clearPending();
        return staleCartError('Originating cart session is no longer active');
      }
      if (fallbackAdd) {
        return createFreshCartWithLine(fallbackAdd, operationId, true);
      }
      clearPending();
      return { status: 'ok', value: emptyPublicCart(defaultCurrency) };
    }
    const expectedVersion =
      replayExpectedVersion ?? Math.max(1, stored.version);
    const res = await requestJson(
      `/api/storefront/cart/commands?merchantSlug=${encodeURIComponent(merchantSlug)}`,
      {
        method: 'POST',
        token: stored.token,
        body: { command, expectedVersion, operationId },
      }
    );
    if (!res.ok) {
      const code =
        typeof res.data.code === 'string' ? res.data.code : undefined;
      if (!res.data.cart && isRebootstrapTrigger(res.status, code)) {
        clearEdgeCartSession(merchantSlug, options.storage);
        if (replayOperationId) {
          clearPending();
          return staleCartError('Originating cart session expired');
        }
        if (fallbackAdd) {
          return createFreshCartWithLine(fallbackAdd, operationId, false);
        }
        clearPending();
        await bootstrapSession();
        return { status: 'ok', value: emptyPublicCart(defaultCurrency) };
      }
      const syncedCart = res.data.cart
        ? persistServerCart(stored.token, res.data)
        : null;
      if (code === 'version_conflict') {
        clearPending();
        return {
          status: 'conflict',
          currentVersion: syncedCart?.version ?? stored.version + 1,
        };
      }
      if (res.timedOut || res.status === 0 || res.status >= 500) {
        pendingMutation = {
          kind: 'command',
          operationId,
          cartId: stored.cartId,
          sessionToken: stored.token,
          expectedVersion,
          command,
        };
        return { status: 'indeterminate', operationId };
      }
      clearPending();
      return {
        status: 'error',
        code: mapServerCartErrorCode(res.status, code, 'INVALID_REQUEST'),
        message: 'Cart command rejected',
      };
    }
    const mapped = persistServerCart(stored.token, res.data);
    if (!mapped) return staleCartError('Malformed cart command response');
    pendingMutation = null;
    return { status: 'ok', value: mapped };
  };

  const { prepareCheckoutUnlocked, openCheckoutUnlocked } =
    createEdgeCheckoutActions({
      merchantSlug,
      rootDomain,
      nowFn,
      storage: options.storage,
      navigateFn,
      readPublicUnlocked,
      requestJson,
    });

  return {
    readPublic: () => serialize(readPublicUnlocked),
    reconcile: (opId) =>
      serialize(() =>
        reconcilePendingCartMutation({
          operationId: opId,
          pending: pendingMutation,
          stored: readEdgeCartSession(merchantSlug, nowFn(), options.storage),
          clearPending: () => {
            pendingMutation = null;
          },
          replayCreate: (input, id) =>
            createFreshCartWithLine(input, id, false),
          replayCommand: (cmd, id, ver) =>
            runSessionCommand(cmd, undefined, id, ver),
        })
      ),
    add: (input) =>
      serialize(() =>
        runSessionCommand(
          {
            type: 'add',
            item: buildCartLineItem(input),
            quantity: input.quantity,
          },
          input
        )
      ),
    remove: (lineId) =>
      serialize(() => runSessionCommand({ type: 'remove', lineId })),
    setQuantity: (lineId, quantity) =>
      serialize(() =>
        runSessionCommand({ type: 'set_quantity', lineId, quantity })
      ),
    prepareCheckout: () => serialize(prepareCheckoutUnlocked),
    openCheckout: () => serialize(openCheckoutUnlocked),
  };
}
