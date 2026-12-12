import 'server-only';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { reconcileJumiaWebStockFeed } from './web-stock-feed-reconcile';
import { createJumiaWebStockReadTransport } from './web-stock-read-transport';
import {
  isStockWorkUuid,
  snapshotMappings,
  snapshotScope,
} from './web-stock-sync-send';

type Effects = Parameters<typeof reconcileJumiaWebStockFeed>[0];
type Work = NonNullable<Awaited<ReturnType<Effects['loadAcceptedStockFeed']>>>;
type Outcome = Parameters<Effects['recordStockFeedSettlement']>[1];
type Selection = Omit<Work, 'mappings'>;
type CredentialReader = Parameters<
  typeof createJumiaWebStockReadTransport
>[0]['loadCredential'];

type ScopedExecutor = Readonly<{
  /** One exact operation; release the database transaction before resolving. */
  load_feed_reconciliation: (
    args: Readonly<{ p_lease: string }>,
    signal: AbortSignal
  ) => Promise<unknown>;
  /** Only the actual durable COMMIT may produce { status: 'committed', value }.
   * Never emit an acknowledgement from a statement, retry or readback. */
  settle_authorized_feed: (
    args: Readonly<{
      p_batch: string;
      p_lease: string;
      p_attempt: string;
      p_feed: string;
      p_outcomes: Outcome;
    }>,
    signal: AbortSignal
  ) => Promise<unknown>;
}>;

const SELECTION_KEYS = [
  'state',
  'leaseId',
  'batchId',
  'attemptId',
  'feedId',
  'expiresAt',
  'scope',
] as const;
const SCOPE_KEYS = [
  'environment',
  'merchantId',
  'integrationId',
  'shopId',
  'marketplaceKey',
  'connectionType',
  'grantRevision',
] as const;
const MEMBER_KEYS = ['mappingId', 'sellerSku', 'id', 'stock'] as const;
const MAX_RENEWAL_MS = 5 * 60_000;
const MAX_SQL_STOCK = 2_147_483_647;

function exactData<K extends string>(value: unknown, keys: readonly K[]) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Reflect.ownKeys(value).length !== keys.length
  )
    return null;
  const fields: [K, unknown][] = [];
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) return null;
    fields.push([key, descriptor.value]);
  }
  return Object.fromEntries(fields) as Record<K, unknown>;
}

function realId(value: unknown): value is string {
  return (
    isStockWorkUuid(value) && value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
  );
}

function readSelection(
  row: Record<(typeof SELECTION_KEYS)[number], unknown>
): Selection | null {
  const { state, leaseId, batchId, attemptId, feedId, expiresAt } = row;
  const scopeData = exactData(row.scope, SCOPE_KEYS);
  if (
    !scopeData ||
    !realId(scopeData.shopId) ||
    !realId(scopeData.merchantId) ||
    !realId(scopeData.integrationId) ||
    state !== 'accepted' ||
    !realId(leaseId) ||
    !realId(batchId) ||
    !realId(attemptId) ||
    !realId(feedId) ||
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt)
  )
    return null;
  const scope = snapshotScope(scopeData as Work['scope']);
  return scope
    ? Object.freeze({
        state,
        leaseId,
        batchId,
        attemptId,
        feedId,
        expiresAt,
        scope,
      })
    : null;
}

function sameSelection(expected: Selection, actual: Selection): boolean {
  return (
    expected.leaseId === actual.leaseId &&
    expected.batchId === actual.batchId &&
    expected.attemptId === actual.attemptId &&
    expected.feedId === actual.feedId &&
    expected.expiresAt === actual.expiresAt &&
    expected.state === actual.state &&
    SCOPE_KEYS.every((key) => expected.scope[key] === actual.scope[key])
  );
}

function readMappings(value: unknown): Work['mappings'] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100)
    return null;
  const rows = [];
  const productIds = new Set<string>();
  for (const item of value as readonly unknown[]) {
    const row = exactData(item, MEMBER_KEYS);
    if (!row) return null;
    const { mappingId, sellerSku, id, stock } = row;
    if (
      !realId(mappingId) ||
      typeof sellerSku !== 'string' ||
      !realId(id) ||
      productIds.has(id) ||
      typeof stock !== 'number' ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      stock > MAX_SQL_STOCK
    )
      return null;
    rows.push({ mappingId, sellerSku, id, stock });
    productIds.add(id);
  }
  return snapshotMappings(rows);
}

/** Dormant one-run binding to an exact independently authorized renewal.
 * The executor owns the two named SQL operations only, in separate closed
 * transactions. No scheduler, credential escalation, or provider side effect
 * is implicit in constructing this binding. */
export function createJumiaWebStockAuthorizedReconciliation({
  selected,
  executor,
  loadCredential,
}: Readonly<{
  selected: Selection;
  executor: ScopedExecutor;
  /** Independently read the current authorized bearer for this renewal. */
  loadCredential: CredentialReader;
}>) {
  let expected: Selection | null = null;
  try {
    const data = exactData(selected, SELECTION_KEYS);
    if (data) expected = readSelection(data);
  } catch {
    // An unreadable trusted selection is not authority.
  }
  let used = false;

  return async function run(caller: AbortSignal): Promise<'held' | 'settled'> {
    if (used) return 'held';
    used = true;
    const identity = expected;
    if (!identity || caller.aborted) return 'held';
    const now = createJumiaDeadlineClock();
    const budget = identity.expiresAt - now();
    if (!(budget > 0 && budget <= MAX_RENEWAL_MS)) return 'held';
    const timer = new AbortController();
    const signal = AbortSignal.any([caller, timer.signal]);
    const live = () => !signal.aborted && now() < identity.expiresAt;
    const interrupted = Promise.withResolvers<'held'>();
    const onAbort = () => interrupted.resolve('held');
    signal.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => timer.abort(), Math.ceil(budget));
    try {
      if (!live()) return 'held';
      const wire = createJumiaWebStockReadTransport({
        loadCredential: (work, requestSignal) =>
          live() && sameSelection(identity, work)
            ? loadCredential(work, requestSignal)
            : Promise.resolve(null),
      });
      const attempt = reconcileJumiaWebStockFeed(
        {
          async loadAcceptedStockFeed(requestSignal) {
            if (!live()) return null;
            const row = await executor.load_feed_reconciliation(
              { p_lease: identity.leaseId },
              requestSignal
            );
            if (!live()) return null;
            const record = exactData(row, [...SELECTION_KEYS, 'mappings']);
            if (!record) return null;
            const returned = readSelection(record);
            if (!returned || !sameSelection(identity, returned)) return null;
            const mappings = readMappings(record.mappings);
            return mappings && live()
              ? Object.freeze({ ...returned, mappings })
              : null;
          },
          ...wire,
          async recordStockFeedSettlement(work, outcomes, requestSignal) {
            if (!live() || !sameSelection(identity, work)) return null;
            const { batchId, leaseId, attemptId, feedId } = identity;
            const receipt = await executor.settle_authorized_feed(
              Object.freeze({
                p_batch: batchId,
                p_lease: leaseId,
                p_attempt: attemptId,
                p_feed: feedId,
                p_outcomes: outcomes,
              }),
              requestSignal
            );
            const response = exactData(receipt, ['status', 'value']);
            return live() &&
              response?.status === 'committed' &&
              response.value === true
              ? Object.freeze({ batchId, leaseId, attemptId, feedId })
              : null;
          },
        },
        signal
      );
      const result = await Promise.race([attempt, interrupted.promise]);
      return live() ? result : 'held';
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
      timer.abort();
    }
  };
}
