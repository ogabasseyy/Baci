import 'server-only';
import type { observeJumiaOperationalAuthority } from './web-operational-observation-store';
import { isJumiaOrderUuid } from './web-order-sync-selection';

type ObservationStore = Parameters<
  typeof observeJumiaOperationalAuthority
>[0]['store'];
type Scope = Parameters<ObservationStore['open_observation']>[0];
type Evidence = Parameters<ObservationStore['record_observation']>[0];
type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** Raw result for this exact statement, resolved only after ReadyForQuery. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  getTransactionStatus: () => 'I' | 'T' | 'E' | null;
  /** Literal true only after idle release or physical destruction. Never pool a discarded session. */
  dispose: (disposition: Disposition) => boolean;
}>;
type AcquireSession = (signal: AbortSignal) => Promise<Session | null>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const DURABILITY = "SET LOCAL synchronous_commit = 'on'";
const FSYNC = 'SHOW fsync';
const OPEN =
  'SELECT jumia_operational_private.open_observation($1::jsonb) AS result';
const RECORD =
  'SELECT jumia_operational_private.record_observation($1::jsonb) AS result';

function unconfirmed() {
  return new Error('Jumia operational observation transaction unconfirmed');
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function dataField(value: object, key: string): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function noRowTag(result: Result | null, command: 'BEGIN' | 'SET' | 'COMMIT') {
  return (
    result?.command === command &&
    Array.isArray(result.rows) &&
    result.rows.length === 0
  );
}

function scalar(
  result: Result | null,
  command: 'SHOW' | 'SELECT',
  column: 'fsync' | 'result'
) {
  if (
    result?.command !== command ||
    !Array.isArray(result.rows) ||
    result.rows.length !== 1
  )
    return undefined;
  const row = dataField(result.rows, '0');
  return isObject(row) && Reflect.ownKeys(row).length === 1
    ? dataField(row, column)
    : undefined;
}

function openValue(value: unknown) {
  if (value === null) return null;
  if (!isObject(value) || Reflect.ownKeys(value).length !== 2)
    throw unconfirmed();
  const leaseId = dataField(value, 'leaseId');
  const expiresAt = dataField(value, 'expiresAt');
  if (
    !isJumiaOrderUuid(leaseId) ||
    leaseId === '00000000-0000-0000-0000-000000000000' ||
    leaseId === 'ffffffff-ffff-ffff-ffff-ffffffffffff' ||
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= 0
  )
    throw unconfirmed();
  return Object.freeze({ leaseId, expiresAt });
}

function recordValue(value: unknown) {
  if (typeof value !== 'boolean') throw unconfirmed();
  return value;
}

function dispose(session: Session, disposition: Disposition) {
  try {
    const acknowledged: unknown = session.dispose(disposition);
    if (acknowledged === true) return true;
    // Drain nonconforming promises/thenables without waiting for or accepting
    // a late acknowledgement. Do not call disposition twice.
    void Promise.resolve()
      .then(() => acknowledged)
      .catch(() => undefined);
  } catch {
    // The driver owns teardown; do not surface its errors.
  }
  return false;
}

/** Dormant fixed-operation adapter. The trusted acquirer lends one exclusive
 * idle direct native session per call: no transaction-rollback mode, queued
 * work, multiplexing, emulated acknowledgements, or replay. */
export function createJumiaWebOperationalObservationExecutor(
  acquireSession: AcquireSession
) {
  async function commitObservation(
    [statement, input]: [typeof OPEN, Scope] | [typeof RECORD, Evidence],
    signal: AbortSignal
  ) {
    if (signal.aborted) throw unconfirmed();
    const aborted = Promise.withResolvers<null>();
    const cancel = () => aborted.resolve(null);
    signal.addEventListener('abort', cancel, { once: true });
    let session: Session | null = null;
    let disposition: Disposition = 'discard';
    let released = false;
    let value: ReturnType<typeof openValue> | ReturnType<typeof recordValue>;
    try {
      const json = JSON.stringify(input);
      if (typeof json !== 'string' || signal.aborted) throw unconfirmed();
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

      const query = async (
        sql: string,
        state: 'I' | 'T',
        values?: unknown[]
      ) => {
        if (signal.aborted) return null;
        const response = await Promise.race([
          values ? active.query(sql, values) : active.query(sql),
          aborted.promise,
        ]);
        return active.getTransactionStatus() === state && !signal.aborted
          ? response
          : null;
      };
      if (!noRowTag(await query(BEGIN, 'T'), 'BEGIN')) throw unconfirmed();
      if (!noRowTag(await query(DURABILITY, 'T'), 'SET')) throw unconfirmed();
      if (scalar(await query(FSYNC, 'T'), 'SHOW', 'fsync') !== 'on')
        throw unconfirmed();
      const projected = scalar(
        await query(statement, 'T', [json]),
        'SELECT',
        'result'
      );
      value =
        statement === OPEN ? openValue(projected) : recordValue(projected);

      // NULL and false are known denials, not authority. Even that envelope
      // requires a native COMMIT acknowledgement and an idle release.
      if (!noRowTag(await query('COMMIT', 'I'), 'COMMIT') || signal.aborted)
        throw unconfirmed();
      disposition = 'reuse';
    } catch {
      // An uncertain result is never replayed, read back, or promoted.
      throw unconfirmed();
    } finally {
      signal.removeEventListener('abort', cancel);
      if (session) released = dispose(session, disposition);
    }
    if (!released || signal.aborted) throw unconfirmed();
    return { status: 'committed', value } as const;
  }

  return {
    open_observation: (scope, signal) =>
      commitObservation([OPEN, scope], signal),
    record_observation: (evidence, signal) =>
      commitObservation([RECORD, evidence], signal),
  } satisfies ObservationStore;
}
