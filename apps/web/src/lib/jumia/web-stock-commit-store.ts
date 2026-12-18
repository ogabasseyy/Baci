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
  /** Raw result for this exact statement, resolved only after ReadyForQuery. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  /** The latest raw PostgreSQL ReadyForQuery status. */
  getTransactionStatus: () => 'I' | 'T' | 'E' | null;
  /** Return true synchronously only after handing back the idle session or
   * physically destroying it for discard. Never pool a discarded session. */
  dispose: (disposition: Disposition) => boolean;
}>;
type AcquireSession = (signal: AbortSignal) => Promise<Session | null>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const ENFORCE_DURABILITY = "SET LOCAL synchronous_commit = 'on'";
const SHOW_FSYNC = 'SHOW fsync';
const SOURCE_ADMISSION =
  'SELECT jumia_stock_private.commit_source_stock_attempt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::numeric,$7::numeric,$8::text) AS receipt';
const AUTOMATIC_ADMISSION =
  'SELECT jumia_stock_private.commit_automatic_stock_attempt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::numeric,$7::numeric,$8::text) AS receipt';
const QUOTA_TTL_SECONDS = 15;

function validId(id: unknown): id is string {
  return isStockWorkUuid(id) && id !== 'ffffffff-ffff-ffff-ffff-ffffffffffff';
}

function record(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function dataField(value: object, key: string): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field && Object.hasOwn(field, 'value') ? field.value : undefined;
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

function scalar(
  result: Result | null,
  command: 'SHOW' | 'SELECT',
  column: 'fsync' | 'receipt'
) {
  if (
    result?.command !== command ||
    !Array.isArray(result.rows) ||
    result.rows.length !== 1
  )
    return undefined;
  const row = result.rows[0];
  return record(row) && Reflect.ownKeys(row).length === 1
    ? dataField(row, column)
    : undefined;
}

function dispose(session: Session, disposition: Disposition) {
  try {
    const acknowledged: unknown = session.dispose(disposition);
    if (acknowledged === true) return true;
    // A nonconforming driver may return a promise or thenable. Drain any
    // eventual rejection, but never wait for or accept a late release.
    void Promise.resolve()
      .then(() => acknowledged)
      .catch(() => undefined);
    return false;
  } catch {
    // Never surface driver errors, authorize a send, or hand off twice.
    return false;
  }
}

/**
 * Dormant boundary for one exclusive, idle, trusted scheduler session per
 * call. The acquirer must guarantee direct PostgreSQL commit semantics, no
 * transaction-rollback mode or replay, and destruction on uncertain state.
 */
function createCommitStore(
  acquireSession: AcquireSession,
  admission: typeof SOURCE_ADMISSION | typeof AUTOMATIC_ADMISSION
) {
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
      let disposed = false;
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
        if (active?.getTransactionStatus() !== 'I' || signal.aborted)
          return null;
        const issued = Math.floor(Date.now() / 1_000);
        const expires = issued + QUOTA_TTL_SECONDS;
        if (
          !Number.isSafeInteger(issued) ||
          issued <= 0 ||
          !Number.isSafeInteger(expires)
        )
          return null;

        const query = async (
          sql: string,
          expectedState: 'I' | 'T',
          values?: unknown[]
        ) => {
          if (signal.aborted) return null;
          const result = await Promise.race([
            values ? active.query(sql, values) : active.query(sql),
            aborted.promise,
          ]);
          return !signal.aborted &&
            active.getTransactionStatus() === expectedState
            ? (result ?? null)
            : null;
        };
        if (!noRowTag(await query(BEGIN, 'T'), 'BEGIN')) return null;
        // Do not inherit a pooled session's asynchronous commit setting.
        if (!noRowTag(await query(ENFORCE_DURABILITY, 'T'), 'SET')) return null;
        // Preflight blocks unsafe sessions before admission. SQL 182000 also
        // checks fsync at the write, so preflight cannot replace that check.
        if (scalar(await query(SHOW_FSYNC, 'T'), 'SHOW', 'fsync') !== 'on')
          return null;
        const receipt = scalar(
          await query(admission, 'T', [
            batchId,
            leaseId,
            proofId,
            authorityId,
            permitId,
            issued,
            expires,
            wireSha256,
          ]),
          'SELECT',
          'receipt'
        );
        if (receipt === null) {
          // Only an exact SQL NULL is a known refusal. Malformed or uncertain
          // responses discard the connection without issuing more SQL.
          if (noRowTag(await query('ROLLBACK', 'I'), 'ROLLBACK'))
            disposition = 'reuse';
          return null;
        }

        const attemptId = exactAttempt(receipt, frame);
        if (!attemptId || !noRowTag(await query('COMMIT', 'I'), 'COMMIT'))
          return null;
        disposition = 'reuse';
        confirmedAttempt = attemptId;
      } catch {
        // An unknown transaction is never read back, retried or promoted.
        return null;
      } finally {
        signal.removeEventListener('abort', cancel);
        if (session) disposed = dispose(session, disposition);
      }
      return !disposed || signal.aborted
        ? null
        : Object.freeze({
            ...frame,
            status: 'committed' as const,
            attemptId: confirmedAttempt,
          });
    },
  };
}

export function createJumiaWebStockCommitStore(acquireSession: AcquireSession) {
  return createCommitStore(acquireSession, SOURCE_ADMISSION);
}

export function createJumiaWebAutomaticStockCommitStore(
  acquireSession: AcquireSession
) {
  return createCommitStore(acquireSession, AUTOMATIC_ADMISSION);
}
