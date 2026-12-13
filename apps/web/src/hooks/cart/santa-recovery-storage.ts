import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import {
  isNonEmptyString,
  isRecord,
  isValidSantaRecovery,
  type PersistedWebSantaBeforeFence,
  type PersistedWebSantaCleanup,
  type PersistedWebSantaRecovery,
  type PersistedWebSantaSent,
} from './santa-recovery-validation';

export type {
  PersistedWebSantaBeforeFence,
  PersistedWebSantaCleanup,
  PersistedWebSantaRecovery,
  PersistedWebSantaSent,
};

interface PersistedWebSantaStore {
  pinnedLines: { cartId: string; lineIds: string[] } | null;
  recoveries: PersistedWebSantaRecovery[];
}

const MAX_PINNED_LINES = 20;
const MAX_RECOVERIES = 4;

export function getSantaRecoveryStorageKey(
  merchantSlug?: string | null
): string {
  const slug = merchantSlug?.trim();
  return slug
    ? `baci-santa-cart-state-v1-${slug}`
    : 'baci-santa-cart-state-v1-default';
}

function readStore(merchantSlug?: string | null): PersistedWebSantaStore {
  if (typeof window === 'undefined') {
    return { pinnedLines: null, recoveries: [] };
  }
  try {
    const raw = window.localStorage.getItem(
      getSantaRecoveryStorageKey(merchantSlug)
    );
    if (!raw) return { pinnedLines: null, recoveries: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { pinnedLines: null, recoveries: [] };
    const rawPinned = parsed.pinnedLines;
    const pinnedLines =
      isRecord(rawPinned) &&
      isNonEmptyString(rawPinned.cartId) &&
      Array.isArray(rawPinned.lineIds)
        ? {
            cartId: rawPinned.cartId,
            lineIds: rawPinned.lineIds
              .filter(isNonEmptyString)
              .slice(-MAX_PINNED_LINES),
          }
        : null;
    const recoveries = Array.isArray(parsed.recoveries)
      ? parsed.recoveries.filter(isValidSantaRecovery).slice(-MAX_RECOVERIES)
      : [];
    return { pinnedLines, recoveries };
  } catch {
    return { pinnedLines: null, recoveries: [] };
  }
}

function writeStore(
  merchantSlug: string | null | undefined,
  store: PersistedWebSantaStore
): void {
  if (typeof window === 'undefined') return;
  const key = getSantaRecoveryStorageKey(merchantSlug);
  const pinnedEmpty =
    !store.pinnedLines || store.pinnedLines.lineIds.length === 0;
  try {
    if (pinnedEmpty && store.recoveries.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(store));
  } catch {
    // Storage quota/privacy denials must never crash storefront actions.
  }
}

export function recordPinnedSantaLine(
  merchantSlug: string | null | undefined,
  cartId: string,
  lineId: string
): void {
  const store = readStore(merchantSlug);
  const existing =
    store.pinnedLines?.cartId === cartId ? store.pinnedLines.lineIds : [];
  if (existing.includes(lineId)) return;
  store.pinnedLines = {
    cartId,
    lineIds: [...existing, lineId].slice(-MAX_PINNED_LINES),
  };
  writeStore(merchantSlug, store);
}

export function isPinnedSantaLine(
  merchantSlug: string | null | undefined,
  cartId: string | null | undefined,
  lineId: string | null | undefined
): boolean {
  if (!cartId || !lineId) return false;
  const store = readStore(merchantSlug);
  return (
    store.pinnedLines?.cartId === cartId &&
    store.pinnedLines.lineIds.includes(lineId)
  );
}

export function prunePinnedSantaLines(
  merchantSlug: string | null | undefined,
  snapshot: CartSnapshot
): void {
  const store = readStore(merchantSlug);
  if (!store.pinnedLines) return;
  if (
    snapshot.state === 'completed' ||
    snapshot.state === 'expired' ||
    snapshot.state === 'canceled' ||
    store.pinnedLines.cartId !== snapshot.cartId
  ) {
    store.pinnedLines = null;
    writeStore(merchantSlug, store);
    return;
  }
  const activeIds = new Set(snapshot.lines.map((line) => line.id));
  const nextIds = store.pinnedLines.lineIds.filter((id) => activeIds.has(id));
  if (nextIds.length !== store.pinnedLines.lineIds.length) {
    store.pinnedLines =
      nextIds.length > 0
        ? { cartId: store.pinnedLines.cartId, lineIds: nextIds }
        : null;
    writeStore(merchantSlug, store);
  }
}

export function hasPersistedWebSantaRecovery(
  merchantSlug?: string | null
): boolean {
  return readStore(merchantSlug).recoveries.length > 0;
}

export function loadPersistedWebSantaRecoveries(
  merchantSlug?: string | null
): PersistedWebSantaRecovery[] {
  return readStore(merchantSlug).recoveries;
}

export function savePersistedWebSantaSent(
  merchantSlug: string | null | undefined,
  record: PersistedWebSantaSent
): void {
  const store = readStore(merchantSlug);
  const original = store.recoveries.find(
    (r) => r.operationId === record.operationId
  );
  // Idempotent retries must not extend the in-flight grace period.
  if (
    original?.kind === 'sent' &&
    original.sentAt !== undefined &&
    original.cartId === record.cartId &&
    original.merchantId === record.merchantId &&
    original.before.version === record.before.version
  )
    return;
  store.recoveries = [
    ...store.recoveries.filter((r) => r.operationId !== record.operationId),
    record,
  ].slice(-MAX_RECOVERIES);
  writeStore(merchantSlug, store);
}

export function savePersistedWebSantaCleanup(
  merchantSlug: string | null | undefined,
  record: PersistedWebSantaCleanup,
  replaceOperationId?: string
): void {
  const store = readStore(merchantSlug);
  store.recoveries = [
    ...store.recoveries.filter(
      (r) =>
        r.operationId !== record.operationId &&
        (!replaceOperationId || r.operationId !== replaceOperationId)
    ),
    record,
  ].slice(-MAX_RECOVERIES);
  writeStore(merchantSlug, store);
}

export function persistSantaCleanupState(
  merchantSlug: string | null | undefined,
  cleanup: {
    operationId: string;
    cookieEpoch: string | null | undefined;
    receipt: CartSnapshot;
    line: CartLine;
  },
  replaceOperationId?: string
): void {
  savePersistedWebSantaCleanup(
    merchantSlug,
    {
      kind: 'cleanup',
      merchantId: cleanup.receipt.merchantId,
      cartId: cleanup.receipt.cartId,
      cookieEpoch: cleanup.cookieEpoch,
      operationId: cleanup.operationId,
      receipt: cleanup.receipt,
      line: cleanup.line,
    },
    replaceOperationId
  );
}

export function clearPersistedWebSantaRecovery(
  merchantSlug: string | null | undefined,
  operationId: string
): void {
  const store = readStore(merchantSlug);
  const next = store.recoveries.filter((r) => r.operationId !== operationId);
  if (next.length === store.recoveries.length) return;
  store.recoveries = next;
  writeStore(merchantSlug, store);
}

export function clearAllPersistedWebSantaRecoveries(
  merchantSlug?: string | null
): void {
  const store = readStore(merchantSlug);
  if (store.recoveries.length === 0) return;
  store.recoveries = [];
  writeStore(merchantSlug, store);
}

export function settlePersistedWebSantaOffer(
  merchantSlug: string | null | undefined,
  operationId: string,
  cartId: string,
  lineId: string
): void {
  recordPinnedSantaLine(merchantSlug, cartId, lineId);
  clearPersistedWebSantaRecovery(merchantSlug, operationId);
}
