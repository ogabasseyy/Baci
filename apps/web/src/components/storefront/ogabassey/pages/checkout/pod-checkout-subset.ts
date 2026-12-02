import type { CartItem, SharedCartDisplayItem } from '@/hooks/cart/cart-types';

export const POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY =
  'baci:pod-checked-out-line-ids';
export const POD_COMPLETED_CLEANUP_ORDERS_STORAGE_KEY =
  'baci:pod-completed-cleanup-orders';
const MAX_RECORDED_CLEANUP_ORDERS = 20;

export function hasCompletedOrderCartCleanup(
  orderKey: string | null | undefined
): boolean {
  if (!orderKey || typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(
      POD_COMPLETED_CLEANUP_ORDERS_STORAGE_KEY
    );
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.includes(orderKey);
  } catch {
    return false;
  }
}

export function markCompletedOrderCartCleanup(
  orderKey: string | null | undefined
): void {
  if (!orderKey || typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(
      POD_COMPLETED_CLEANUP_ORDERS_STORAGE_KEY
    );
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const existing = Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is string => typeof entry === 'string' && entry.length > 0
        )
      : [];
    const next = [...existing.filter((entry) => entry !== orderKey), orderKey].slice(
      -MAX_RECORDED_CLEANUP_ORDERS
    );
    window.sessionStorage.setItem(
      POD_COMPLETED_CLEANUP_ORDERS_STORAGE_KEY,
      JSON.stringify(next)
    );
  } catch {
    // Best-effort storage when sessionStorage is blocked.
  }
}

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
