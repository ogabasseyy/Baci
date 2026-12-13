import {
  consumeOrderCartCleanupInState,
  markOrderCartCleanedInState,
  parseOrderCartCleanupState,
  recordOrderCartCleanupInState,
  resolveOrderCartCleanupAction,
  serializeOrderCartCleanupState,
} from '@baci/shared/contracts';
import { syncStorage } from '@/lib/storage';
import { useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';

const STORAGE_KEY = 'baci:mobile-scoped-order-cart-cleanup';

function readState() {
  try {
    return parseOrderCartCleanupState(syncStorage.getItem(STORAGE_KEY));
  } catch {
    return parseOrderCartCleanupState(null);
  }
}

function writeState(
  state: ReturnType<typeof parseOrderCartCleanupState>
): void {
  try {
    syncStorage.setItem(STORAGE_KEY, serializeOrderCartCleanupState(state));
  } catch {
    // Best-effort persistence when storage is unavailable.
  }
}

/**
 * Persist whether a submitted order is a full cart or a partial POD/prepaid
 * subset against its order ID so every post-order payment completion rail
 * removes only purchased lines (or refreshes the shared cart) without wiping
 * remaining unpurchased items.
 */
export function recordScopedOrderCartCleanup(
  orderId: string | null | undefined,
  scopedItemIds: readonly string[] | undefined
): void {
  const key = orderId?.trim();
  if (!key) return;
  const current = readState();
  const validIds = (scopedItemIds ?? []).filter((id) => id.length > 0);
  const next = recordOrderCartCleanupInState(
    current,
    [key],
    validIds,
    validIds.length > 0
  );
  if (next !== current) {
    writeState(next);
  }
}

/**
 * Single unified executor for completed-order cart cleanup across every mobile
 * payment rail (gateway WebView, bank transfer, crypto, BNPL, deferred bank
 * offer, Redvault paid fence).
 */
export async function clearCartForCompletedOrder({
  orderId,
  clearCart,
  removeItem,
}: {
  orderId?: string | null;
  clearCart: () => void | Promise<void>;
  removeItem?: (itemId: string) => void;
}): Promise<void> {
  const shared = useNativeSharedCartStore.getState();
  const key = orderId?.trim();
  if (!key) {
    if (shared.enabled) {
      await shared.refresh?.();
      return;
    }
    await clearCart();
    return;
  }

  const current = readState();
  const { outcome, changed } = consumeOrderCartCleanupInState(current, [key]);

  const decision = resolveOrderCartCleanupAction(outcome, {
    sharedCartEnabled: shared.enabled,
  });
  if (decision.action === 'noop') return;
  if (decision.action === 'refresh_shared') {
    if (!shared.refresh) return;
    await shared.refresh();
  } else if (decision.action === 'remove_lines') {
    const remove = removeItem ?? useCartStore.getState().removeItem;
    if (!remove) return;
    for (const itemId of decision.lineIds) {
      remove(itemId);
    }
  } else {
    await clearCart();
  }

  // Persist cleaned marker only after the cart mutation succeeds so retryable
  // storage/network failures never drop cleanup on the next attempt.
  if (changed) {
    const latest = readState();
    const { nextState, changed: latestChanged } =
      consumeOrderCartCleanupInState(latest, [key]);
    if (latestChanged) {
      writeState(nextState);
    }
  }
}

export function markScopedOrderCartCleaned(
  orderId: string | null | undefined
): void {
  const key = orderId?.trim();
  if (!key) return;
  const current = readState();
  const next = markOrderCartCleanedInState(current, [key]);
  if (next !== current) {
    writeState(next);
  }
}

/**
 * Protect unrelated items in the shopper's current mobile cart when resuming a
 * historical order (for example, an unpaid order created on the web or another
 * device). Orders that already have a pending cart-cleanup entry on this device
 * keep their recorded scope; unrecorded orders are marked cleaned so payment
 * completion rails resolve to a no-op instead of `clear_all`.
 */
export function preserveCartForResumedOrder(
  orderId: string | null | undefined
): void {
  const key = orderId?.trim();
  if (!key) return;
  const current = readState();
  if (Object.hasOwn(current.pending, key)) {
    return;
  }
  const next = markOrderCartCleanedInState(current, [key]);
  if (next !== current) {
    writeState(next);
  }
}

export function resetScopedOrderCartCleanupForTests(): void {
  try {
    syncStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore cleanup errors in tests.
  }
}
