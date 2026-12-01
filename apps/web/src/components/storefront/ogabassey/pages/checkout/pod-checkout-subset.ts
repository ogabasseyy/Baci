import type { CartItem, SharedCartDisplayItem } from '@/hooks/cart/cart-types';

export const POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY =
  'baci:pod-checked-out-line-ids';

export function saveScopedCheckoutLineIds(
  cartItemIds: readonly string[],
  isPartialSubset: boolean
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!isPartialSubset || cartItemIds.length === 0) {
      window.sessionStorage.removeItem(POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(
      POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY,
      JSON.stringify(cartItemIds)
    );
  } catch {
    // Best-effort storage when sessionStorage is blocked.
  }
}

export function consumeScopedCheckoutLineIds(): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(
      POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY
    );
    if (!raw) return null;
    window.sessionStorage.removeItem(POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY);
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const ids = parsed.filter(
      (item): item is string => typeof item === 'string' && item.length > 0
    );
    return ids.length > 0 ? ids : null;
  } catch {
    return null;
  }
}

export function getSelectedSharedCartLineIds(
  items: readonly (CartItem & Partial<Pick<SharedCartDisplayItem, 'serverLineId'>>)[],
  isPartialSubset: boolean
): string[] | undefined {
  if (!isPartialSubset || items.length === 0) {
    return undefined;
  }
  const lineIds: string[] = [];
  for (const item of items) {
    if (typeof item.serverLineId !== 'string' || item.serverLineId.length === 0) {
      return undefined;
    }
    lineIds.push(item.serverLineId);
  }
  return lineIds;
}
