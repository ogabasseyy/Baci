export const ORDER_CART_CLEANUP_MAX_ENTRIES = 20;
export const ORDER_CART_CLEANUP_TTL_MS = 24 * 60 * 60 * 1000;

export type OrderCartCleanupEntry =
  | { kind: 'full'; expiresAt?: number }
  | { kind: 'subset'; lineIds: string[]; expiresAt?: number }
  | { kind: 'expired' };

export interface OrderCartCleanupState {
  pending: Record<string, OrderCartCleanupEntry>;
  cleaned: string[];
  subsetEvicted?: boolean;
}

export type ConsumedOrderCartCleanup =
  | { status: 'already_cleaned' }
  | { status: 'expired' }
  | { status: 'subset'; lineIds: string[] }
  | { status: 'full' }
  | { status: 'unknown' };

export type OrderCartCleanupAction =
  | { action: 'noop' }
  | { action: 'refresh_shared' }
  | { action: 'remove_lines'; lineIds: string[] }
  | { action: 'clear_all' };

function normalizeStrings(raw: readonly unknown[]): string[] {
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed) unique.add(trimmed);
  }
  return [...unique];
}

export function normalizeOrderCleanupKeys(
  keys: readonly (string | null | undefined)[]
): string[] {
  return normalizeStrings(keys);
}

function parsePendingEntry(
  raw: unknown,
  nowMs: number
): OrderCartCleanupEntry | null {
  if (Array.isArray(raw)) {
    const lineIds = normalizeStrings(raw);
    return lineIds.length > 0 ? { kind: 'subset', lineIds } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    kind?: unknown;
    lineIds?: unknown;
    expiresAt?: unknown;
  };
  if (candidate.kind === 'expired') return { kind: 'expired' };
  const expiresAt =
    typeof candidate.expiresAt === 'number' &&
    Number.isFinite(candidate.expiresAt)
      ? candidate.expiresAt
      : undefined;
  if (expiresAt !== undefined && expiresAt <= nowMs) {
    return { kind: 'expired' };
  }
  if (candidate.kind === 'full') {
    return expiresAt !== undefined
      ? { kind: 'full', expiresAt }
      : { kind: 'full' };
  }
  if (candidate.kind === 'subset' && Array.isArray(candidate.lineIds)) {
    const lineIds = normalizeStrings(candidate.lineIds);
    if (lineIds.length === 0) return null;
    return expiresAt !== undefined
      ? { kind: 'subset', lineIds, expiresAt }
      : { kind: 'subset', lineIds };
  }
  return null;
}

export function parseOrderCartCleanupState(
  raw: string | null | undefined,
  nowMs: number = Date.now()
): OrderCartCleanupState {
  if (!raw) return { pending: {}, cleaned: [], subsetEvicted: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { pending: {}, cleaned: [], subsetEvicted: false };
    }
    const record = parsed as {
      pending?: unknown;
      cleaned?: unknown;
      subsetEvicted?: unknown;
    };
    const pending: Record<string, OrderCartCleanupEntry> = {};
    if (
      record.pending &&
      typeof record.pending === 'object' &&
      !Array.isArray(record.pending)
    ) {
      for (const [key, value] of Object.entries(
        record.pending as Record<string, unknown>
      )) {
        if (!key) continue;
        const entry = parsePendingEntry(value, nowMs);
        if (entry) pending[key] = entry;
      }
    }
    const cleaned = Array.isArray(record.cleaned)
      ? record.cleaned.filter(
          (id): id is string => typeof id === 'string' && id.length > 0
        )
      : [];
    return {
      pending,
      cleaned,
      subsetEvicted: record.subsetEvicted === true,
    };
  } catch {
    return { pending: {}, cleaned: [], subsetEvicted: false };
  }
}

export function serializeOrderCartCleanupState(
  state: OrderCartCleanupState
): string {
  const allPending = Object.entries(state.pending);
  const evictCount = Math.max(
    0,
    allPending.length - ORDER_CART_CLEANUP_MAX_ENTRIES
  );
  const evictedEntries = allPending.slice(0, evictCount);
  const keptPending = allPending.slice(evictCount);
  const cleanedPruned = state.cleaned.length > ORDER_CART_CLEANUP_MAX_ENTRIES;
  const subsetEvicted =
    state.subsetEvicted === true ||
    cleanedPruned ||
    evictedEntries.some(
      ([, entry]) => entry.kind === 'subset' || entry.kind === 'expired'
    );
  const cleanedEntries = state.cleaned.slice(-ORDER_CART_CLEANUP_MAX_ENTRIES);
  return JSON.stringify({
    pending: Object.fromEntries(keptPending),
    cleaned: cleanedEntries,
    ...(subsetEvicted ? { subsetEvicted: true } : {}),
  });
}

export function recordOrderCartCleanupInState(
  state: OrderCartCleanupState,
  keys: readonly (string | null | undefined)[],
  lineIds: readonly string[],
  isPartialSubset: boolean,
  nowMs: number = Date.now()
): OrderCartCleanupState {
  const normalized = normalizeOrderCleanupKeys(keys);
  if (normalized.length === 0) return state;

  const validLineIds = normalizeStrings(lineIds);
  const expiresAt = nowMs + ORDER_CART_CLEANUP_TTL_MS;
  const entry: OrderCartCleanupEntry = isPartialSubset
    ? validLineIds.length > 0
      ? { kind: 'subset', lineIds: [...validLineIds], expiresAt }
      : { kind: 'expired' }
    : { kind: 'full', expiresAt };

  const pending = { ...state.pending };
  const keySet = new Set(normalized);
  for (const key of normalized) {
    delete pending[key];
    pending[key] = entry;
  }
  const cleaned = state.cleaned.filter((existing) => !keySet.has(existing));
  return {
    pending,
    cleaned,
    subsetEvicted: state.subsetEvicted === true,
  };
}

export function consumeOrderCartCleanupInState(
  state: OrderCartCleanupState,
  keys: readonly (string | null | undefined)[]
): {
  nextState: OrderCartCleanupState;
  outcome: ConsumedOrderCartCleanup;
  changed: boolean;
} {
  const normalized = normalizeOrderCleanupKeys(keys);
  if (normalized.length === 0) {
    return { nextState: state, outcome: { status: 'unknown' }, changed: false };
  }

  if (normalized.some((key) => state.cleaned.includes(key))) {
    return {
      nextState: state,
      outcome: { status: 'already_cleaned' },
      changed: false,
    };
  }

  let matched: OrderCartCleanupEntry | null = null;
  for (const key of normalized) {
    const entry = state.pending[key];
    if (!entry) continue;
    if (entry.kind === 'subset') {
      matched = entry;
      break;
    }
    if (entry.kind === 'expired') {
      matched = entry;
      continue;
    }
    matched ??= entry;
  }

  if (!matched) {
    if (state.subsetEvicted) {
      // A prior subset record was pruned at capacity; fail closed rather than
      // treating an unrecorded key as proof of a whole-cart purchase.
      return {
        nextState: state,
        outcome: { status: 'expired' },
        changed: false,
      };
    }
    return { nextState: state, outcome: { status: 'unknown' }, changed: false };
  }

  const pending = { ...state.pending };
  for (const key of normalized) {
    delete pending[key];
  }
  const cleaned = [
    ...state.cleaned.filter((existing) => !normalized.includes(existing)),
    ...normalized,
  ];
  return {
    nextState: {
      pending,
      cleaned,
      subsetEvicted: state.subsetEvicted === true,
    },
    outcome:
      matched.kind === 'subset'
        ? { status: 'subset', lineIds: matched.lineIds }
        : matched.kind === 'expired'
          ? { status: 'expired' }
          : { status: 'full' },
    changed: true,
  };
}

export function markOrderCartCleanedInState(
  state: OrderCartCleanupState,
  keys: readonly (string | null | undefined)[]
): OrderCartCleanupState {
  const normalized = normalizeOrderCleanupKeys(keys);
  if (normalized.length === 0) return state;

  const pending = { ...state.pending };
  for (const key of normalized) {
    delete pending[key];
  }
  const cleaned = [
    ...state.cleaned.filter((existing) => !normalized.includes(existing)),
    ...normalized,
  ];
  return { pending, cleaned, subsetEvicted: state.subsetEvicted === true };
}

export function resolveOrderCartCleanupAction(
  outcome: ConsumedOrderCartCleanup,
  { sharedCartEnabled }: { sharedCartEnabled?: boolean }
): OrderCartCleanupAction {
  if (outcome.status === 'already_cleaned') {
    return { action: 'noop' };
  }
  if (outcome.status === 'expired') {
    return sharedCartEnabled
      ? { action: 'refresh_shared' }
      : { action: 'noop' };
  }
  if (outcome.status === 'subset') {
    return sharedCartEnabled
      ? { action: 'refresh_shared' }
      : { action: 'remove_lines', lineIds: outcome.lineIds };
  }
  if (outcome.status === 'unknown' && sharedCartEnabled) {
    return { action: 'refresh_shared' };
  }
  return { action: 'clear_all' };
}
