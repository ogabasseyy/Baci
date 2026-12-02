import { syncStorage } from '@/lib/storage';
import { useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';

const STORAGE_KEY = 'baci:mobile-scoped-order-cart-cleanup';
const MAX_ENTRIES = 20;

interface StoredScopedOrders {
  pending: Record<string, string[]>;
  cleaned: string[];
}

function readState(): StoredScopedOrders {
  try {
    const raw = syncStorage.getItem(STORAGE_KEY);
    if (!raw) return { pending: {}, cleaned: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { pending: {}, cleaned: [] };
    }
    const record = parsed as Partial<StoredScopedOrders>;
    return {
      pending:
        record.pending && typeof record.pending === 'object'
          ? { ...record.pending }
          : {},
      cleaned: Array.isArray(record.cleaned)
        ? record.cleaned.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return { pending: {}, cleaned: [] };
  }
}

function writeState(state: StoredScopedOrders): void {
  try {
    const pendingEntries = Object.entries(state.pending).slice(-MAX_ENTRIES);
    const cleanedEntries = state.cleaned.slice(-MAX_ENTRIES);
    syncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        pending: Object.fromEntries(pendingEntries),
        cleaned: cleanedEntries,
      })
    );
  } catch {
    // Best-effort persistence when storage is unavailable.
  }
}

/**
 * Persist the submitted subset of cart line IDs against an order ID so
 * external payment-gateway completion screens remove only those purchased lines
 * (or refresh the shared cart) without wiping remaining unpurchased items.
 */
export function recordScopedOrderCartCleanup(
  orderId: string | null | undefined,
  scopedItemIds: readonly string[] | undefined
): void {
  const key = orderId?.trim();
  if (!key) return;
  const state = readState();
  if (scopedItemIds && scopedItemIds.length > 0) {
    state.pending[key] = [...scopedItemIds];
    state.cleaned = state.cleaned.filter((id) => id !== key);
  } else {
    delete state.pending[key];
  }
  writeState(state);
}

/**
 * Clean up cart state after an order's payment completes on any gateway screen.
 * Falls through to `clearCart()` for full-cart orders (no recorded subset).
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
  const key = orderId?.trim();
  if (!key) {
    await clearCart();
    return;
  }

  const state = readState();
  if (state.cleaned.includes(key)) {
    return;
  }

  const scopedIds = state.pending[key];
  if (!scopedIds || scopedIds.length === 0) {
    await clearCart();
    return;
  }

  delete state.pending[key];
  state.cleaned = [...state.cleaned, key];
  writeState(state);

  const shared = useNativeSharedCartStore.getState();
  if (shared.enabled) {
    await shared.refresh?.();
    return;
  }

  const remove = removeItem ?? useCartStore.getState().removeItem;
  for (const itemId of scopedIds) {
    remove(itemId);
  }
}

export function resetScopedOrderCartCleanupForTests(): void {
  try {
    syncStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore cleanup errors in tests.
  }
}
