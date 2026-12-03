import {
  type ConsumedOrderCartCleanup,
  consumeOrderCartCleanupInState,
  markOrderCartCleanedInState,
  parseOrderCartCleanupState,
  recordOrderCartCleanupInState,
  resolveOrderCartCleanupAction,
  serializeOrderCartCleanupState,
} from '@baci/shared/contracts';
import type { CartItem, SharedCartDisplayItem } from '@/hooks/cart/cart-types';

export const POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY =
  'baci:pod-checkout-order-cleanup';

function getCleanupStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  }
}

function readWebCleanupState() {
  const storage = getCleanupStorage();
  if (!storage) return parseOrderCartCleanupState(null);
  try {
    return parseOrderCartCleanupState(
      storage.getItem(POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY)
    );
  } catch {
    return parseOrderCartCleanupState(null);
  }
}

function writeWebCleanupState(
  state: ReturnType<typeof parseOrderCartCleanupState>
): void {
  const storage = getCleanupStorage();
  if (!storage) return;
  try {
    storage.setItem(
      POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY,
      serializeOrderCartCleanupState(state)
    );
  } catch {
    // Best-effort storage when browser storage is blocked.
  }
}

/**
 * Record whether a created/initialized checkout order is a full cart or a
 * partial POD/prepaid subset, keyed by its order ID and/or payment reference.
 * Uses localStorage (cross-tab safe, 24h TTL) so BNPL popups and new-tab
 * gateway redirects always resolve the exact order's cleanup scope.
 */
export function recordScopedCheckoutOrderCleanup(
  keys: readonly (string | null | undefined)[],
  cartItemIds: readonly string[],
  isPartialSubset: boolean
): void {
  if (typeof window === 'undefined') return;
  const current = readWebCleanupState();
  const next = recordOrderCartCleanupInState(
    current,
    keys,
    cartItemIds,
    isPartialSubset
  );
  if (next !== current) {
    writeWebCleanupState(next);
  }
}

/**
 * Consume the recorded cleanup selection for one verified order and mark its
 * keys cleaned so reloads never repeat or escalate cleanup.
 */
export function consumeScopedCheckoutOrderCleanup(
  keys: readonly (string | null | undefined)[]
): ConsumedOrderCartCleanup {
  if (typeof window === 'undefined') return { status: 'unknown' };
  const current = readWebCleanupState();
  const { nextState, outcome, changed } = consumeOrderCartCleanupInState(
    current,
    keys
  );
  if (changed) {
    writeWebCleanupState(nextState);
  }
  return outcome;
}

export function markWebOrderCartCleaned(
  keys: readonly (string | null | undefined)[]
): void {
  if (typeof window === 'undefined') return;
  const current = readWebCleanupState();
  const next = markOrderCartCleanedInState(current, keys);
  if (next !== current) {
    writeWebCleanupState(next);
  }
}

/**
 * Single unified executor for completed-order cart cleanup across every web
 * payment rail (checkout/success, BNPL launcher, Redvault paid fence).
 */
export function executeWebOrderCartCleanup({
  orderKeys,
  clearCart,
  removeFromCart,
  sharedCartEnabled,
  refreshSharedCart,
}: {
  orderKeys: readonly (string | null | undefined)[];
  clearCart: () => void;
  removeFromCart?: (cartItemId: string) => void;
  sharedCartEnabled?: boolean;
  refreshSharedCart?: () => Promise<void>;
}): void {
  const current = readWebCleanupState();
  const { outcome, changed } = consumeOrderCartCleanupInState(
    current,
    orderKeys
  );
  const decision = resolveOrderCartCleanupAction(outcome, {
    sharedCartEnabled,
  });
  if (decision.action === 'noop') return;
  if (decision.action === 'refresh_shared') {
    if (!refreshSharedCart) return;
    const promise = refreshSharedCart();
    if (promise && typeof promise.then === 'function') {
      void (async () => {
        try {
          await promise;
          if (changed) {
            consumeScopedCheckoutOrderCleanup(orderKeys);
          }
        } catch {
          // Leave pending entry untouched so retryable refresh failures can retry.
        }
      })();
    } else if (changed) {
      consumeScopedCheckoutOrderCleanup(orderKeys);
    }
    return;
  }
  if (decision.action === 'remove_lines') {
    if (!removeFromCart) return;
    for (const id of decision.lineIds) {
      removeFromCart(id);
    }
  } else {
    clearCart();
  }
  if (changed) {
    consumeScopedCheckoutOrderCleanup(orderKeys);
  }
}

export type SharedCartSubsetSelection =
  | { kind: 'full' }
  | { kind: 'subset'; lineIds: string[] }
  | { kind: 'missing_line_ids' };

export function resolveSharedCartSubsetSelection(
  items: readonly (CartItem &
    Partial<Pick<SharedCartDisplayItem, 'serverLineId'>>)[],
  isPartialSubset: boolean
): SharedCartSubsetSelection {
  if (!isPartialSubset || items.length === 0) {
    return { kind: 'full' };
  }
  const lineIds: string[] = [];
  for (const item of items) {
    if (
      typeof item.serverLineId !== 'string' ||
      item.serverLineId.length === 0
    ) {
      return { kind: 'missing_line_ids' };
    }
    lineIds.push(item.serverLineId);
  }
  return { kind: 'subset', lineIds };
}

export function getSelectedSharedCartLineIds(
  items: readonly (CartItem &
    Partial<Pick<SharedCartDisplayItem, 'serverLineId'>>)[],
  isPartialSubset: boolean
): string[] | undefined {
  const selection = resolveSharedCartSubsetSelection(items, isPartialSubset);
  return selection.kind === 'subset' ? selection.lineIds : undefined;
}
