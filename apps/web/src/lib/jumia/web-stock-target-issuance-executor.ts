import 'server-only';
import type { JumiaStockTargetIssuanceStore } from './web-stock-target-issuance-store';

type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** Raw result for this exact query, resolved only after ReadyForQuery. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  /** The most recent raw PostgreSQL ReadyForQuery status. */
  getTransactionStatus: () => 'I' | 'T' | 'E' | null;
  /** Return literal true only after synchronously releasing for reuse or
   * physically destroying for discard. Never pool a discarded session. */
  dispose: (disposition: Disposition) => boolean;
}>;
type Acquire = (signal: AbortSignal) => Promise<Session | null>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const DURABILITY = "SET LOCAL synchronous_commit = 'on'";
const FSYNC = 'SHOW fsync';
const OPEN =
  'SELECT jumia_stock_private.open_stock_target_lookup(p_observation => $1::uuid,p_scope => $2::jsonb,p_mapping => $3::uuid) AS result';
const ISSUE =
  'SELECT jumia_stock_private.issue_stock_target_batch(p_evidence => $1::jsonb) AS result';

function unconfirmed() {
  return new Error('Jumia stock target issuance transaction unconfirmed');
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldValue(
  response: Result | null,
  command: 'SELECT' | 'SHOW',
  column: 'result' | 'fsync'
): unknown {
  if (
    response?.command !== command ||
    !Array.isArray(response.rows) ||
    response.rows.length !== 1
  )
    throw unconfirmed();
  const row: unknown = response.rows[0];
  if (!isObject(row) || Reflect.ownKeys(row).length !== 1) throw unconfirmed();
  const field = Object.getOwnPropertyDescriptor(row, column);
  if (!field || !Object.hasOwn(field, 'value')) throw unconfirmed();
  return field.value;
}

function hasTag(response: Result | null, command: string) {
  return (
    response?.command === command &&
    Array.isArray(response.rows) &&
    response.rows.length === 0
  );
}

function dispose(session: Session, disposition: Disposition) {
  try {
    const acknowledged: unknown = session.dispose(disposition);
    if (acknowledged === true) return true;
    // Drain malformed promises or thenables without accepting a late release.
    void Promise.resolve()
      .then(() => acknowledged)
      .catch(() => undefined);
    return false;
  } catch {
    // The trusted driver owns teardown. Never release a session twice.
    return false;
  }
}

/** Only the two private issuance procedures can be called. The trusted
 * acquirer owns one exclusive direct session per call and must not multiplex,
 * queue other work, retry queries, or emulate PostgreSQL's command statuses. */
export function createJumiaWebStockTargetIssuanceExecutor(
  acquireSession: Acquire
): JumiaStockTargetIssuanceStore {
  async function committed(
    statement: typeof OPEN | typeof ISSUE,
    snapshotValues: () => unknown[],
    signal: AbortSignal
  ) {
    if (signal.aborted) throw unconfirmed();
    const aborted = Promise.withResolvers<null>();
    const cancel = () => aborted.resolve(null);
    signal.addEventListener('abort', cancel, { once: true });
    let session: Session | null = null;
    let disposition: Disposition = 'discard';
    let value: object | null;
    let disposed = false;
    try {
      const values = snapshotValues();
      if (signal.aborted) throw unconfirmed();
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
        throw unconfirmed();

      const query = (text: string, parameters?: unknown[]) => {
        if (signal.aborted) throw unconfirmed();
        return Promise.race([
          parameters ? active.query(text, parameters) : active.query(text),
          aborted.promise,
        ]);
      };
      const begin = await query(BEGIN);
      if (!hasTag(begin, 'BEGIN') || active.getTransactionStatus() !== 'T')
        throw unconfirmed();
      const durability = await query(DURABILITY);
      if (!hasTag(durability, 'SET') || active.getTransactionStatus() !== 'T')
        throw unconfirmed();
      // Synchronous commit does not make an fsync-disabled server durable.
      const fsync = await query(FSYNC);
      if (
        active.getTransactionStatus() !== 'T' ||
        fieldValue(fsync, 'SHOW', 'fsync') !== 'on'
      )
        throw unconfirmed();
      const selected = await query(statement, values);
      if (active.getTransactionStatus() !== 'T') throw unconfirmed();
      const projected = fieldValue(selected, 'SELECT', 'result');
      if (projected !== null && !isObject(projected)) throw unconfirmed();
      value = projected;

      // SQL NULL is a valid held result. The bridge still needs a commit
      // receipt; it never treats NULL as a lookup or issued batch.
      const confirmation = await query('COMMIT');
      if (
        !hasTag(confirmation, 'COMMIT') ||
        active.getTransactionStatus() !== 'I' ||
        signal.aborted
      )
        throw unconfirmed();
      disposition = 'reuse';
    } catch {
      // No rollback, read-back or retry as an alternate acknowledgement.
      throw unconfirmed();
    } finally {
      signal.removeEventListener('abort', cancel);
      if (session) disposed = dispose(session, disposition);
    }
    if (!disposed || signal.aborted) throw unconfirmed();
    return { status: 'committed', value } as const;
  }

  return {
    open_stock_target_lookup: (args, signal) =>
      committed(
        OPEN,
        () => [
          args.p_observation,
          JSON.stringify(args.p_scope),
          args.p_mapping,
        ],
        signal
      ),
    issue_stock_target_batch: (args, signal) =>
      committed(ISSUE, () => [JSON.stringify(args.p_evidence)], signal),
  };
}
