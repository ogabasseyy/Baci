import 'server-only';
import { createJumiaWebAutomaticStockCommitStore } from './web-stock-commit-store';
import { jumiaStockLifecycleShapes } from './web-stock-issued-work';
import { type Identity, lookup } from './web-stock-target-proof-shapes';

type Acquire = Parameters<typeof createJumiaWebAutomaticStockCommitStore>[0];
type Session = NonNullable<Awaited<ReturnType<Acquire>>>;
type Result = Awaited<ReturnType<Session['query']>>;
type Disposition = Parameters<Session['dispose']>[0];
type Scope = Identity['scope'];
type ScopeBinding = { observationId: string; scope: Scope; batchId: string };
type Feed = {
  batchId: string;
  leaseId: string;
  attemptId: string;
  feedId: string;
};
type Outcomes = readonly Readonly<{
  mappingId: string;
  sellerSku: string;
  productId: string;
  stock: number;
  outcome: 'applied' | 'failed';
}>[];

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const DURABILITY = "SET LOCAL synchronous_commit = 'on'";
const FSYNC = 'SHOW fsync';
const statements = {
  issued:
    'SELECT jumia_stock_private.load_issued_stock_work($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb) AS result',
  accept:
    'SELECT jumia_stock_private.record_acceptance($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result',
  open: 'SELECT jumia_stock_private.open_issued_feed_reconciliation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::uuid,$7::jsonb,$8::uuid) AS result',
  load: 'SELECT jumia_stock_private.load_feed_reconciliation($1::uuid) AS result',
  settle:
    'SELECT jumia_stock_private.settle_authorized_feed($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb) AS result',
  recoveryHint:
    'SELECT jumia_stock_private.read_native_issued_stock_work_hint($1::jsonb,$2::uuid) AS result',
  originalObservation:
    'SELECT jumia_operational_private.read_observation($1::uuid,$2::jsonb) AS result',
} as const;

function recoveryScopeJson(scope: Scope): string | null {
  try {
    if (!scope || typeof scope !== 'object' || Array.isArray(scope))
      return null;
    const entries: [string, unknown][] = [];
    for (const key of Reflect.ownKeys(scope)) {
      if (typeof key !== 'string') return null;
      const field = Object.getOwnPropertyDescriptor(scope, key);
      if (!field?.enumerable || !Object.hasOwn(field, 'value')) return null;
      entries.push([key, field.value]);
    }
    const parsed = lookup.shape.scope.safeParse(Object.fromEntries(entries));
    return parsed.success ? JSON.stringify(parsed.data) : null;
  } catch {
    return null;
  }
}

function hasTag(result: Result | null, command: string) {
  return (
    result?.command === command &&
    Array.isArray(result.rows) &&
    result.rows.length === 0
  );
}

function field(result: Result | null, command: string, key: string): unknown {
  if (
    result?.command !== command ||
    !Array.isArray(result.rows) ||
    result.rows.length !== 1
  )
    return undefined;
  const row = result.rows[0];
  if (
    typeof row !== 'object' ||
    row === null ||
    Reflect.ownKeys(row).length !== 1
  )
    return undefined;
  return Object.getOwnPropertyDescriptor(row, key)?.value;
}

function dispose(session: Session, disposition: Disposition): boolean {
  try {
    const receipt: unknown = session.dispose(disposition);
    if (receipt === true) return true;
    void Promise.resolve(receipt).catch(() => undefined);
  } catch {
    // The acquirer owns teardown; a failed release is never acknowledged.
  }
  return false;
}

function validResult(operation: keyof typeof statements, value: unknown) {
  if (operation === 'accept' || operation === 'settle')
    return typeof value === 'boolean';
  if (value === null) return true;
  if (operation === 'open')
    return jumiaStockLifecycleShapes.uuid.safeParse(value).success;
  if (operation === 'recoveryHint' || operation === 'originalObservation')
    return (
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) === Object.prototype
    );
  return typeof value === 'object' && !Array.isArray(value);
}

/** Closed owner-side transactions for fixed stock operations only. The
 * shared commit store uses guarded 197000 admission for this automatic path. */
export function createJumiaWebStockLifecycleExecutor(acquire: Acquire) {
  async function committed(
    operation: keyof typeof statements,
    values: unknown[],
    signal: AbortSignal
  ) {
    if (signal.aborted) return null;
    const cancelled = Promise.withResolvers<null>();
    const onAbort = () => cancelled.resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    let session: Session | null = null;
    let disposition: Disposition = 'discard';
    let released = false;
    let value: unknown;
    try {
      const pending = acquire(signal).then((found) => {
        if (found && signal.aborted) {
          dispose(found, 'discard');
          return null;
        }
        session = found;
        return found;
      });
      const active = await Promise.race([pending, cancelled.promise]);
      if (active?.getTransactionStatus() !== 'I' || signal.aborted) return null;
      async function query(sql: string, state: 'I' | 'T', args?: unknown[]) {
        if (signal.aborted || !active) return null;
        const result = await Promise.race([
          active.query(sql, args),
          cancelled.promise,
        ]);
        return !signal.aborted && active.getTransactionStatus() === state
          ? result
          : null;
      }
      if (
        !hasTag(await query(BEGIN, 'T'), 'BEGIN') ||
        !hasTag(await query(DURABILITY, 'T'), 'SET') ||
        field(await query(FSYNC, 'T'), 'SHOW', 'fsync') !== 'on'
      )
        return null;
      value = field(
        await query(statements[operation], 'T', values),
        'SELECT',
        'result'
      );
      if (
        !validResult(operation, value) ||
        !hasTag(await query('COMMIT', 'I'), 'COMMIT')
      )
        return null;
      disposition = 'reuse';
    } catch {
      return null;
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (session) released = dispose(session, disposition);
    }
    return released && !signal.aborted
      ? { status: 'committed' as const, value }
      : null;
  }

  return Object.freeze({
    ...createJumiaWebAutomaticStockCommitStore(acquire),
    async read_native_issued_stock_work_hint(
      { p_scope, p_mapping }: { p_scope: Scope; p_mapping: string },
      signal: AbortSignal
    ) {
      if (
        signal.aborted ||
        !jumiaStockLifecycleShapes.uuid.safeParse(p_mapping).success
      )
        return null;
      const scope = recoveryScopeJson(p_scope);
      return scope === null
        ? null
        : await committed('recoveryHint', [scope, p_mapping], signal);
    },
    async readOriginalObservation(
      { scope, observationId }: { scope: Scope; observationId: string },
      signal: AbortSignal
    ) {
      if (
        signal.aborted ||
        !jumiaStockLifecycleShapes.uuid.safeParse(observationId).success
      )
        return null;
      const json = recoveryScopeJson(scope);
      if (json === null) return null;
      return (
        (await committed('originalObservation', [observationId, json], signal))
          ?.value ?? null
      );
    },
    loadIssued(
      {
        batchId,
        proofId,
        observationId,
        mappingId,
        scope,
      }: ScopeBinding & { proofId: string; mappingId: string },
      signal: AbortSignal
    ) {
      return committed(
        'issued',
        [batchId, proofId, observationId, mappingId, JSON.stringify(scope)],
        signal
      );
    },
    recordAcceptance(
      { batchId, leaseId, attemptId, feedId }: Feed,
      signal: AbortSignal
    ) {
      return committed('accept', [batchId, leaseId, attemptId, feedId], signal);
    },
    openReconciliation(
      {
        batchId,
        attemptId,
        feedId,
        mappingId,
        sellerSku,
        observationId,
        scope,
        previousLeaseId,
      }: ScopeBinding &
        Omit<Feed, 'leaseId'> & {
          mappingId: string;
          sellerSku: string;
          previousLeaseId: string | null;
        },
      signal: AbortSignal
    ) {
      return committed(
        'open',
        [
          batchId,
          attemptId,
          feedId,
          mappingId,
          sellerSku,
          observationId,
          JSON.stringify(scope),
          previousLeaseId,
        ],
        signal
      );
    },
    async load_feed_reconciliation(
      { p_lease }: { p_lease: string },
      signal: AbortSignal
    ) {
      return (await committed('load', [p_lease], signal))?.value ?? null;
    },
    settle_authorized_feed(
      {
        p_batch,
        p_lease,
        p_attempt,
        p_feed,
        p_outcomes,
      }: {
        p_batch: string;
        p_lease: string;
        p_attempt: string;
        p_feed: string;
        p_outcomes: Outcomes;
      },
      signal: AbortSignal
    ) {
      return committed(
        'settle',
        [p_batch, p_lease, p_attempt, p_feed, JSON.stringify(p_outcomes)],
        signal
      );
    },
  });
}
