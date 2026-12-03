import 'server-only';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  isStockWorkUuid,
  type JumiaStockLease,
  type JumiaStockLeaseMapping,
  snapshotMappings,
  snapshotScope,
} from './web-stock-sync-send';

type AcceptedWork = JumiaStockLease &
  Readonly<{
    state: 'accepted';
    attemptId: string;
    feedId: string;
    mappings: readonly JumiaStockLeaseMapping[];
  }>;
type Outcome = Readonly<{
  mappingId: string;
  sellerSku: string;
  productId: string;
  stock: number;
  outcome: 'applied' | 'failed';
}>;
type Effects = Readonly<{
  /** The selected lease must fence the accepted batch and its immutable rows. */
  loadAcceptedStockFeed: (signal: AbortSignal) => Promise<AcceptedWork | null>;
  reserveStockFeedRead: (
    work: AcceptedWork,
    signal: AbortSignal
  ) => Promise<{ consume: () => boolean } | null>;
  /** Exactly one fixed-origin GET /feeds/{feedId}; immediate wire dispatch,
   * with no transparent retries or redirects and a bounded JSON reader. */
  readStockFeedOnce: (
    work: AcceptedWork,
    signal: AbortSignal
  ) => Promise<{ status: number; hasContentRange: boolean; body: unknown }>;
  /** Atomic CAS of exact accepted attempt, scope and every mapping version. */
  recordStockFeedSettlement: (
    work: AcceptedWork,
    outcome: readonly Outcome[],
    signal: AbortSignal
  ) => Promise<Pick<
    AcceptedWork,
    'attemptId' | 'batchId' | 'feedId' | 'leaseId'
  > | null>;
}>;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Read only the documented terminal stock statuses. Neither HTTP 404 nor
 * feed-level failure without exact per-item coverage proves safe requeue.
 */
function exactStockOutcomes(
  body: unknown,
  work: AcceptedWork
): readonly Outcome[] | null {
  if (
    !record(body) ||
    body.feedSid !== work.feedId ||
    body.feedType !== 'STOCK_UPDATE' ||
    (body.status !== 'FAILED' && body.status !== 'COMPLETED') ||
    body.total !== work.mappings.length ||
    !Array.isArray(body.feedItems) ||
    body.feedItems.length !== work.mappings.length
  )
    return null;
  const expected = new Map(work.mappings.map((row) => [row.sellerSku, row]));
  const results = new Map<string, Outcome>();
  let failed = 0;
  for (const item of body.feedItems as readonly unknown[]) {
    if (!record(item) || typeof item.sellerSKU !== 'string') return null;
    const row = expected.get(item.sellerSKU);
    if (
      !row ||
      item.productSid !== row.id ||
      results.has(row.mappingId) ||
      (item.status !== 'COMPLETED' && item.status !== 'FAILED')
    )
      return null;
    const failure = item.status === 'FAILED';
    if (failure) failed++;
    results.set(
      row.mappingId,
      Object.freeze({
        mappingId: row.mappingId,
        sellerSku: row.sellerSku,
        productId: row.id,
        stock: row.stock,
        outcome: failure ? 'failed' : 'applied',
      })
    );
  }
  if (
    body.failed !== failed ||
    body.completed !== work.mappings.length - failed ||
    (body.status === 'FAILED' && failed === 0)
  )
    return null;
  const ordered: Outcome[] = [];
  for (const { mappingId } of work.mappings) {
    const outcome = results.get(mappingId);
    if (!outcome) return null;
    ordered.push(outcome);
  }
  return Object.freeze(ordered);
}

/** Source-only stock reconciliation. Never sends stock or releases an unknown attempt. */
export async function reconcileJumiaWebStockFeed(
  ports: Effects,
  signal: AbortSignal
): Promise<'held' | 'settled'> {
  const clock = createJumiaDeadlineClock();
  const live = (deadline: number) => !signal.aborted && clock() < deadline;
  try {
    if (signal.aborted) return 'held';
    const loaded = await ports.loadAcceptedStockFeed(signal);
    if (!loaded) return 'held';
    const { attemptId, batchId, expiresAt, feedId, leaseId, state } = loaded;
    if (
      state !== 'accepted' ||
      ![attemptId, batchId, feedId, leaseId].every(isStockWorkUuid) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt - clock() > 5 * 60_000 ||
      !live(expiresAt)
    )
      return 'held';
    const scope = snapshotScope(loaded.scope);
    const mappings = snapshotMappings(loaded.mappings);
    if (!scope || !mappings || !live(expiresAt)) return 'held';
    const work = Object.freeze({
      attemptId,
      batchId,
      expiresAt,
      feedId,
      leaseId,
      state,
      scope,
      mappings,
    });
    const permit = await ports.reserveStockFeedRead(work, signal);
    if (
      !permit ||
      !live(expiresAt) ||
      permit.consume() !== true ||
      !live(expiresAt)
    )
      return 'held';
    const response = await ports.readStockFeedOnce(work, signal);
    if (
      !live(expiresAt) ||
      response.status !== 200 ||
      response.hasContentRange !== false
    )
      return 'held';
    const outcomes = exactStockOutcomes(response.body, work);
    if (!outcomes || !live(expiresAt)) return 'held';
    const confirmed = await ports.recordStockFeedSettlement(
      work,
      outcomes,
      signal
    );
    return live(expiresAt) &&
      confirmed?.leaseId === leaseId &&
      confirmed.batchId === batchId &&
      confirmed.attemptId === attemptId &&
      confirmed.feedId === feedId
      ? 'settled'
      : 'held';
  } catch {
    // A lost read or settlement response has no meaning for a stock retry.
    return 'held';
  }
}
