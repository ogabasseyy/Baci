import 'server-only';
import type { ExecuteJumiaOrderSql } from './web-order-durable-ports';
import { readJumiaExpoAck } from './web-order-expo-ack';
import type { ExecuteJumiaExpoSql } from './web-order-expo-settlement';

type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** Raw result for this exact query, resolved after its ReadyForQuery. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  /** The latest raw PostgreSQL ReadyForQuery status, not an inferred flag. */
  getTransactionStatus: () => 'I' | 'T' | 'E' | null;
  /** Discard destroys the physical session and never returns it to the pool. */
  dispose: (disposition: Disposition) => void;
}>;
type Acquire = (signal: AbortSignal) => Promise<Session | null>;
type Call = Parameters<ExecuteJumiaOrderSql> | Parameters<ExecuteJumiaExpoSql>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const DURABILITY = "SET LOCAL synchronous_commit = 'on'";

function unconfirmed() {
  return new Error('Jumia order transaction unconfirmed');
}

// Fix the procedure, parameter names and types here. Snapshot JSON before
// acquisition so a queued caller cannot change what the driver serializes.
function statement([operation, args]: Call): [string, unknown[]] {
  switch (operation) {
    case 'order_expo_terminal':
      return [
        'SELECT jumia_order_private.order_expo_terminal($1::text,$2::jsonb) AS result',
        [args.action, JSON.stringify(args.request)],
      ];
    case 'attest_work_window':
      return [
        'SELECT jumia_order_private.attest_work_window(p_request => $1::jsonb) AS result',
        [JSON.stringify(args.p_request)],
      ];
    case 'import_work_member_with_cache':
    case 'verify_completed_work_member_sample':
      return [
        `SELECT jumia_order_private.${operation}(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb) AS result`,
        [
          args.p_lease,
          args.p_order,
          args.p_listing,
          JSON.stringify(args.p_projection),
          JSON.stringify(args.p_items),
          JSON.stringify(args.p_cache_frame),
        ],
      ];
    case 'finish_work_window':
      return [
        'SELECT jumia_order_private.finish_work_window(p_lease => $1::uuid,p_upper => $2::timestamptz) AS result',
        [args.p_lease, args.p_upper],
      ];
    case 'record_native_order_read_pressure':
      return [
        'SELECT jumia_order_private.record_native_order_read_pressure(p_lease => $1::uuid) AS result',
        [args.p_lease],
      ];
    default:
      throw unconfirmed();
  }
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function singleDataField(
  response: Result | null,
  command: string,
  key: string
) {
  if (
    response?.command !== command ||
    !Array.isArray(response.rows) ||
    response.rows.length !== 1
  )
    throw unconfirmed();
  const row: unknown = response.rows[0];
  if (!isObject(row) || Reflect.ownKeys(row).length !== 1) throw unconfirmed();
  const data = Object.getOwnPropertyDescriptor(row, key);
  if (!data || !Object.hasOwn(data, 'value')) throw unconfirmed();
  return data.value as unknown;
}

function scalar(response: Result | null, [operation, args]: Call) {
  const value = singleDataField(response, 'SELECT', 'result');
  if (operation === 'order_expo_terminal') {
    if (value === null) return null;
    const ack = readJumiaExpoAck(value, args);
    if (!ack) throw unconfirmed();
    return ack;
  }
  if (
    operation === 'finish_work_window' ||
    operation === 'record_native_order_read_pressure' ||
    operation === 'verify_completed_work_member_sample'
  ) {
    if (typeof value !== 'boolean') throw unconfirmed();
  } else if (value !== null && !isObject(value)) {
    throw unconfirmed();
  }
  return value;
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
    session.dispose(disposition);
    return true;
  } catch {
    // The driver owns physical teardown. Never hand it back a second time.
    return false;
  }
}

/** One exclusive, direct PostgreSQL session per call. The trusted acquirer
 * must not queue other commands, multiplex, retry or emulate transaction tags.
 * Busy sessions are rejected in addition to requiring that ownership contract. */
export function createJumiaWebOrderCommitExecutor(
  acquireSession: Acquire
): (...call: Call) => Promise<unknown> {
  return async (...call) => {
    const signal = call[2];
    if (signal.aborted) throw unconfirmed();
    const aborted = Promise.withResolvers<null>();
    const cancel = () => aborted.resolve(null);
    signal.addEventListener('abort', cancel, { once: true });
    let session: Session | null = null;
    let disposition: Disposition = 'discard';
    let committedValue: unknown;
    let disposed = false;
    try {
      const [sql, values] = statement(call);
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
      const fsync = await query('SHOW fsync');
      if (
        singleDataField(fsync, 'SHOW', 'fsync') !== 'on' ||
        active.getTransactionStatus() !== 'T'
      )
        throw unconfirmed();
      const selected = await query(sql, values);
      if (active.getTransactionStatus() !== 'T') throw unconfirmed();
      const value = scalar(selected, call);
      // SQL NULL and false are valid held outcomes. A NULL attestation can
      // revoke an earlier attestation, so do not roll it back merely for being NULL.
      const committed = await query('COMMIT');
      if (
        !hasTag(committed, 'COMMIT') ||
        active.getTransactionStatus() !== 'I' ||
        signal.aborted
      )
        throw unconfirmed();
      disposition = 'reuse';
      committedValue = value;
    } catch {
      // No rollback/readback/retry on the ambiguous connection; destroy it.
      throw unconfirmed();
    } finally {
      signal.removeEventListener('abort', cancel);
      if (session) disposed = dispose(session, disposition);
    }
    if (!disposed || signal.aborted) throw unconfirmed();
    return committedValue;
  };
}
