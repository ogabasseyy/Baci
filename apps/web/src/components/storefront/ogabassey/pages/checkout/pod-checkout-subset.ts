import type { CartItem, SharedCartDisplayItem } from '@/hooks/cart/cart-types';

export const POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY =
  'baci:pod-checkout-order-cleanup';
const MAX_RECORDED_CLEANUP_ORDERS = 20;

export type ScopedCheckoutOrderCleanupEntry =
  | { kind: 'full' }
  | { kind: 'subset'; lineIds: string[] };

export type ConsumedScopedCheckoutCleanup =
  | { status: 'already_cleaned' }
  | { status: 'subset'; lineIds: string[] }
  | { status: 'full' }
  | { status: 'unknown' };

interface StoredScopedCheckoutState {
  pending: Record<string, ScopedCheckoutOrderCleanupEntry>;
  cleaned: string[];
}

function normalizeKeys(keys: readonly (string | null | undefined)[]): string[] {
  const unique = new Set<string>();
  for (const raw of keys) {
    const trimmed = raw?.trim();
    if (trimmed) unique.add(trimmed);
  }
  return [...unique];
}

function readCleanupState(): StoredScopedCheckoutState {
  if (typeof window === 'undefined') {
    return { pending: {}, cleaned: [] };
  }
  try {
    const raw = window.sessionStorage.getItem(
      POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY
    );
    if (!raw) return { pending: {}, cleaned: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { pending: {}, cleaned: [] };
    }
    const record = parsed as { pending?: unknown; cleaned?: unknown };
    const pending: Record<string, ScopedCheckoutOrderCleanupEntry> = {};
    if (
      record.pending &&
      typeof record.pending === 'object' &&
      !Array.isArray(record.pending)
    ) {
      for (const [key, entry] of Object.entries(
        record.pending as Record<string, unknown>
      )) {
        if (!key || !entry || typeof entry !== 'object') continue;
        const candidate = entry as { kind?: unknown; lineIds?: unknown };
        if (candidate.kind === 'full') {
          pending[key] = { kind: 'full' };
        } else if (
          candidate.kind === 'subset' &&
          Array.isArray(candidate.lineIds)
        ) {
          const lineIds = candidate.lineIds.filter(
            (id): id is string => typeof id === 'string' && id.length > 0
          );
          if (lineIds.length > 0) {
            pending[key] = { kind: 'subset', lineIds };
          }
        }
      }
    }
    const cleaned = Array.isArray(record.cleaned)
      ? record.cleaned.filter(
          (id): id is string => typeof id === 'string' && id.length > 0
        )
      : [];
    return { pending, cleaned };
  } catch {
    return { pending: {}, cleaned: [] };
  }
}

function writeCleanupState(state: StoredScopedCheckoutState): void {
  if (typeof window === 'undefined') return;
  try {
    const pendingEntries = Object.entries(state.pending).slice(
      -MAX_RECORDED_CLEANUP_ORDERS
    );
    const cleanedEntries = state.cleaned.slice(-MAX_RECORDED_CLEANUP_ORDERS);
    window.sessionStorage.setItem(
      POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY,
      JSON.stringify({
        pending: Object.fromEntries(pendingEntries),
        cleaned: cleanedEntries,
      })
    );
  } catch {
    // Best-effort storage when sessionStorage is blocked.
  }
}

/**
 * Record whether a created/initialized checkout order is a full cart or a
 * partial POD/prepaid subset, keyed by its order ID and/or payment reference.
 * Never overwrites or removes pending cleanup entries belonging to other orders.
 */
export function recordScopedCheckoutOrderCleanup(
  keys: readonly (string | null | undefined)[],
  cartItemIds: readonly string[],
  isPartialSubset: boolean
): void {
  const normalized = normalizeKeys(keys);
  if (normalized.length === 0 || typeof window === 'undefined') return;

  const state = readCleanupState();
  const validLineIds = cartItemIds.filter((id) => id.length > 0);
  const entry: ScopedCheckoutOrderCleanupEntry =
    isPartialSubset && validLineIds.length > 0
      ? { kind: 'subset', lineIds: [...validLineIds] }
      : { kind: 'full' };

  const keySet = new Set(normalized);
  for (const key of normalized) {
    // Re-insert so the most recently recorded orders stay at the tail of the bounded window.
    delete state.pending[key];
    state.pending[key] = entry;
  }
  state.cleaned = state.cleaned.filter((entryKey) => !keySet.has(entryKey));
  writeCleanupState(state);
}

/**
 * Consume the recorded cleanup selection for one verified order (matched by
 * orderId and/or payment reference) and mark those keys cleaned so reloads
 * never repeat or escalate cleanup.
 */
export function consumeScopedCheckoutOrderCleanup(
  keys: readonly (string | null | undefined)[]
): ConsumedScopedCheckoutCleanup {
  const normalized = normalizeKeys(keys);
  if (normalized.length === 0 || typeof window === 'undefined') {
    return { status: 'unknown' };
  }

  const state = readCleanupState();
  if (normalized.some((key) => state.cleaned.includes(key))) {
    return { status: 'already_cleaned' };
  }

  let matched: ScopedCheckoutOrderCleanupEntry | null = null;
  for (const key of normalized) {
    const entry = state.pending[key];
    if (!entry) continue;
    if (entry.kind === 'subset') {
      matched = entry;
      break;
    }
    matched ??= entry;
  }

  if (!matched) {
    return { status: 'unknown' };
  }

  for (const key of normalized) {
    delete state.pending[key];
  }
  state.cleaned = [
    ...state.cleaned.filter((entryKey) => !normalized.includes(entryKey)),
    ...normalized,
  ];
  writeCleanupState(state);

  return matched.kind === 'subset'
    ? { status: 'subset', lineIds: matched.lineIds }
    : { status: 'full' };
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
