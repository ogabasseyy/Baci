import 'server-only';
import { isStockWorkUuid } from './web-stock-sync-send';

type Frame = Readonly<{
  batchId: string;
  leaseId: string;
  proofId: string;
  authorityId: string;
  permitId: string;
  wireSha256: string;
}>;
type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** Raw node-postgres result; never synthesize or normalize command tags. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  /** Discard destroys the physical session; it must not return to the pool. */
  dispose: (disposition: Disposition) => void;
}>;
type AcquireSession = (signal: AbortSignal) => Promise<Session | null>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const ENFORCE_DURABILITY = "SET LOCAL synchronous_commit = 'on'";
const SELECT =
  'SELECT jumia_stock_private.commit_source_stock_attempt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::numeric,$7::numeric,$8::text) AS receipt';
const QUOTA_TTL_SECONDS = 15;

function validId(id: unknown): id is string {
  return isStockWorkUuid(id) && id !== 'ffffffff-ffff-ffff-ffff-ffffffffffff';
}

function record(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function dataField(value: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

function exactAttempt(value: unknown, frame: Frame): string | null {
  if (
    !record(value) ||
    Reflect.ownKeys(value).length !== 8 ||
    dataField(value, 'status') !== 'provisional' ||
    !Object.entries(frame).every(
      ([key, expected]) => dataField(value, key) === expected
    )
  )
    return null;
  const attemptId = dataField(value, 'attemptId');
  return validId(attemptId) ? attemptId : null;
}

function noRowTag(result: Result | null, command: string): boolean {
  return (
    result?.command === command &&
    Array.isArray(result.rows) &&
    result.rows.length === 0
  );
}

function dispose(session: Session, disposition: Disposition): void {
  try {
    session.dispose(disposition);
  } catch {
    // Never surface driver errors or attempt to hand off a session twice.
  }
}

/**
 * Dormant boundary for one exclusive, idle, trusted scheduler session per
 * call. The acquirer must guarantee direct PostgreSQL commit semantics, no
 * transaction-rollback mode or replay, and destruction on uncertain state.
 */
export function createJumiaWebStockCommitStore(acquireSession: AcquireSession) {
  return {
    async commitExactFrame(
      { batchId, leaseId, proofId, authorityId, permitId, wireSha256 }: Frame,
      signal: AbortSignal
    ) {
      if (
        signal.aborted ||
        ![batchId, leaseId, proofId, authorityId, permitId].every(validId) ||
        typeof wireSha256 !== 'string' ||
        !/^[0-9a-f]{64}$/u.test(wireSha256)
      )
        return null;
      const frame = {
        batchId,
        leaseId,
        proofId,
        authorityId,
        permitId,
        wireSha256,
      };
      const aborted = Promise.withResolvers<null>();
      const cancel = () => aborted.resolve(null);
      signal.addEventListener('abort', cancel, { once: true });
      let session: Session | null = null;
      let disposition: Disposition = 'discard';
      let confirmedAttempt: string;
      try {
        if (signal.aborted) return null;
        const acquisition = acquireSession(signal).then((acquired) => {
          if (acquired && signal.aborted) {
            dispose(acquired, 'discard');
            return null;
          }
          session = acquired;
          return acquired;
        });
        const active = await Promise.race([acquisition, aborted.promise]);
        if (!active || signal.aborted) return null;
        const issued = Math.floor(Date.now() / 1_000);
        const expires = issued + QUOTA_TTL_SECONDS;
        if (
          !Number.isSafeInteger(issued) ||
          issued <= 0 ||
          !Number.isSafeInteger(expires)
        )
          return null;

        const begin = await Promise.race([
          active.query(BEGIN),
          aborted.promise,
        ]);
        if (!noRowTag(begin, 'BEGIN') || signal.aborted) return null;
        // Do not inherit a pooled session's asynchronous commit setting.
        const durability = await Promise.race([
          active.query(ENFORCE_DURABILITY),
          aborted.promise,
        ]);
        if (!noRowTag(durability, 'SET') || signal.aborted) return null;
        const selected = await Promise.race([
          active.query(SELECT, [
            batchId,
            leaseId,
            proofId,
            authorityId,
            permitId,
            issued,
            expires,
            wireSha256,
          ]),
          aborted.promise,
        ]);
        if (selected?.command !== 'SELECT' || signal.aborted) return null;
        const row =
          Array.isArray(selected.rows) && selected.rows.length === 1
            ? selected.rows[0]
            : null;
        const attemptId =
          record(row) && Reflect.ownKeys(row).length === 1
            ? exactAttempt(dataField(row, 'receipt'), frame)
            : null;
        if (signal.aborted) return null;
        if (!attemptId) {
          const rolledBack = await Promise.race([
            active.query('ROLLBACK'),
            aborted.promise,
          ]);
          if (noRowTag(rolledBack, 'ROLLBACK') && !signal.aborted)
            disposition = 'reuse';
          return null;
        }

        const committed = await Promise.race([
          active.query('COMMIT'),
          aborted.promise,
        ]);
        if (!noRowTag(committed, 'COMMIT') || signal.aborted) return null;
        disposition = 'reuse';
        confirmedAttempt = attemptId;
      } catch {
        // An unknown transaction is never read back, retried or promoted.
        return null;
      } finally {
        signal.removeEventListener('abort', cancel);
        if (session) dispose(session, disposition);
      }
      return signal.aborted
        ? null
        : Object.freeze({
            ...frame,
            status: 'committed' as const,
            attemptId: confirmedAttempt,
          });
    },
  };
}
