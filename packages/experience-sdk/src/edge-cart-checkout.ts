import type { BridgeResult, PublicCart } from '@baci/shared/experience';
import { validateTrustedHandoffUrl } from './edge-cart-handoff-url';
import {
  type EdgeCartJsonResponse,
  isRebootstrapTrigger,
  mapServerCartErrorCode,
} from './edge-cart-http';
import { isIndeterminateMutationFailure } from './edge-cart-reconcile';
import {
  clearEdgeCartSession,
  generateEdgeUuid,
  readEdgeCartSession,
  type StorageLike,
} from './edge-cart-storage';

export interface EdgeCheckoutActionsDeps {
  merchantSlug: string;
  rootDomain: string;
  nowFn: () => number;
  storage?: StorageLike;
  navigateFn: (trustedHandoffUrl: string) => void;
  readPublicUnlocked: () => Promise<BridgeResult<PublicCart>>;
  requestJson: (
    path: string,
    init: { method: 'GET' | 'POST'; token?: string; body?: unknown }
  ) => Promise<EdgeCartJsonResponse>;
}

const DEFAULT_PENDING_HANDOFF_TTL_MS = 5 * 60_000;

export function createEdgeCheckoutActions(deps: EdgeCheckoutActionsDeps) {
  let pendingHandoff: {
    url: string;
    handoffId: string;
    expiresAt: number;
    sessionToken: string;
  } | null = null;
  let pendingHandoffOp: {
    operationId: string;
    sessionToken: string;
  } | null = null;

  const prepareCheckoutUnlocked = async (): Promise<
    BridgeResult<{ ready: boolean }>
  > => {
    const snap = await deps.readPublicUnlocked();
    if (snap.status !== 'ok') return snap;
    if (snap.value.lines.length === 0) {
      return {
        status: 'error',
        code: 'CART_ENROLLMENT_REQUIRED',
        message: 'Add an item to your cart before checkout',
      };
    }
    return { status: 'ok', value: { ready: true } };
  };

  const completeHandoffNavigation = (handoff: {
    url: string;
    handoffId: string;
    expiresAt: number;
    sessionToken: string;
  }): BridgeResult<{
    presented: boolean;
    continueUrl: string;
    handoffId: string;
  }> => {
    try {
      deps.navigateFn(handoff.url);
    } catch {
      return {
        status: 'error',
        code: 'UNSUPPORTED_BROWSER_API',
        message: 'Checkout navigation failed; retry checkout to continue',
      };
    }
    pendingHandoff = null;
    pendingHandoffOp = null;
    clearEdgeCartSession(deps.merchantSlug, deps.storage);
    return {
      status: 'ok',
      value: {
        presented: true,
        continueUrl: handoff.url,
        handoffId: handoff.handoffId,
      },
    };
  };

  const openCheckoutUnlocked = async (): Promise<
    BridgeResult<{ presented: boolean; continueUrl: string; handoffId: string }>
  > => {
    const now = deps.nowFn();
    const stored = readEdgeCartSession(deps.merchantSlug, now, deps.storage);
    if (pendingHandoff) {
      if (
        pendingHandoff.expiresAt > now &&
        stored?.scope === 'session' &&
        stored.token === pendingHandoff.sessionToken
      ) {
        return completeHandoffNavigation(pendingHandoff);
      }
      pendingHandoff = null;
    }
    if (stored?.scope !== 'session') {
      pendingHandoffOp = null;
      return {
        status: 'error',
        code: 'CART_ENROLLMENT_REQUIRED',
        message: 'Active cart session required before checkout handoff',
      };
    }
    const operationId =
      pendingHandoffOp?.sessionToken === stored.token
        ? pendingHandoffOp.operationId
        : generateEdgeUuid();
    pendingHandoffOp = { operationId, sessionToken: stored.token };

    const res = await deps.requestJson(
      `/api/storefront/cart/handoff?merchantSlug=${encodeURIComponent(deps.merchantSlug)}`,
      {
        method: 'POST',
        token: stored.token,
        body: {
          destination: { type: 'web', app: 'storefront' },
          operationId,
        },
      }
    );
    if (!res.ok || typeof res.data.continueUrl !== 'string') {
      if (res.ok || isIndeterminateMutationFailure(res)) {
        return {
          status: 'error',
          code: 'SNAPSHOT_STALE',
          message: 'Checkout handoff timed out; retry checkout to continue',
        };
      }
      pendingHandoffOp = null;
      const code =
        typeof res.data.code === 'string' ? res.data.code : undefined;
      if (!res.data.cart && isRebootstrapTrigger(res.status, code)) {
        clearEdgeCartSession(deps.merchantSlug, deps.storage);
        return {
          status: 'error',
          code: 'CART_ENROLLMENT_REQUIRED',
          message: 'Cart session expired; please re-add your items',
        };
      }
      return {
        status: 'error',
        code: mapServerCartErrorCode(res.status, code, 'INVALID_REQUEST'),
        message: 'Could not issue checkout handoff',
      };
    }
    let validated: ReturnType<typeof validateTrustedHandoffUrl>;
    try {
      validated = validateTrustedHandoffUrl(
        res.data.continueUrl,
        deps.merchantSlug,
        deps.rootDomain
      );
    } catch (error) {
      return {
        status: 'error',
        code: 'INVALID_REQUEST',
        message:
          error instanceof Error
            ? error.message
            : 'Untrusted checkout handoff URL',
      };
    }
    pendingHandoffOp = null;
    const issuedAt = deps.nowFn();
    const parsedExpiry =
      typeof res.data.expiresAt === 'string'
        ? Date.parse(res.data.expiresAt)
        : Number.NaN;
    if (Number.isFinite(parsedExpiry) && parsedExpiry <= issuedAt) {
      return {
        status: 'error',
        code: 'SNAPSHOT_STALE',
        message: 'Checkout handoff token already expired',
      };
    }
    pendingHandoff = {
      url: validated.url,
      handoffId: validated.handoffId,
      expiresAt: Number.isFinite(parsedExpiry)
        ? parsedExpiry
        : issuedAt + DEFAULT_PENDING_HANDOFF_TTL_MS,
      sessionToken: stored.token,
    };
    return completeHandoffNavigation(pendingHandoff);
  };

  return { prepareCheckoutUnlocked, openCheckoutUnlocked };
}
