import { syncStorage } from '@/lib/storage';
import { useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';

const STORAGE_KEY = 'baci:mobile-scoped-order-cart-cleanup';
const MAX_ENTRIES = 20;

type ScopedOrderEntry =
  | { kind: 'full' }
  | { kind: 'subset'; lineIds: string[] };

interface StoredScopedOrders {
  pending: Record<string, ScopedOrderEntry>;
  cleaned: string[];
}

function parsePendingEntry(raw: unknown): ScopedOrderEntry | null {
  if (Array.isArray(raw)) {
    // Backwards-compatible parse for legacy string[] entries
    const lineIds = raw.filter(
      (id): id is string => typeof id === 'string' && id.length > 0
    );
    return lineIds.length > 0 ? { kind: 'subset', lineIds } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as { kind?: unknown; lineIds?: unknown };
  if (candidate.kind === 'full') return { kind: 'full' };
  if (candidate.kind === 'subset' && Array.isArray(candidate.lineIds)) {
    const lineIds = candidate.lineIds.filter(
      (id): id is string => typeof id === 'string' && id.length > 0
    );
    return lineIds.length > 0 ? { kind: 'subset', lineIds } : null;
  }
  return null;
}

function readState(): StoredScopedOrders {
  try {
    const raw = syncStorage.getItem(STORAGE_KEY);
    if (!raw) return { pending: {}, cleaned: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { pending: {}, cleaned: [] };
    }
    const record = parsed as { pending?: unknown; cleaned?: unknown };
    const pending: Record<string, ScopedOrderEntry> = {};
    if (record.pending && typeof record.pending === 'object') {
      for (const [key, value] of Object.entries(
        record.pending as Record<string, unknown>
      )) {
        const entry = parsePendingEntry(value);
        if (key && entry) pending[key] = entry;
      }
    }
    return {
      pending,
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
 * Persist whether a submitted order is a full cart or a partial POD/prepaid
 * subset against its order ID so external payment-gateway completion screens
 * remove only the purchased lines (or refresh the shared cart) without wiping
 * remaining unpurchased items.
 */
export function recordScopedOrderCartCleanup(
  orderId: string | null | undefined,
  scopedItemIds: readonly string[] | undefined
): void {
  const key = orderId?.trim();
  if (!key) return;
  const state = readState();
  const validIds = (scopedItemIds ?? []).filter((id) => id.length > 0);
  delete state.pending[key];
  state.pending[key] =
    validIds.length > 0
      ? { kind: 'subset', lineIds: [...validIds] }
      : { kind: 'full' };
  state.cleaned = state.cleaned.filter((id) => id !== key);
  writeState(state);
}

/**
 * Clean up cart state after an order's payment completes on any gateway screen.
 * Refreshes the shared server cart whenever enabled for subset or unrecorded
 * orders so remaining server-cart items are never wiped.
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

  const state = readState();
  if (state.cleaned.includes(key)) {
    return;
  }

  const entry = state.pending[key];
  if (!entry) {
    if (shared.enabled) {
      await shared.refresh?.();
      return;
    }
    await clearCart();
    return;
  }

  delete state.pending[key];
  state.cleaned = [...state.cleaned, key];
  writeState(state);

  if (entry.kind === 'subset') {
    if (shared.enabled) {
      await shared.refresh?.();
      return;
    }
    const remove = removeItem ?? useCartStore.getState().removeItem;
    for (const itemId of entry.lineIds) {
      remove(itemId);
    }
    return;
  }

  await clearCart();
}

export function markScopedOrderCartCleaned(
  orderId: string | null | undefined
): void {
  const key = orderId?.trim();
  if (!key) return;
  const state = readState();
  delete state.pending[key];
  if (!state.cleaned.includes(key)) {
    state.cleaned = [...state.cleaned, key];
  }
  writeState(state);
}

export function resetScopedOrderCartCleanupForTests(): void {
  try {
    syncStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore cleanup errors in tests.
  }
}
