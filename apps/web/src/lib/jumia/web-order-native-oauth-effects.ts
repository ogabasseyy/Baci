import 'server-only';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { nativeOAuthOrderEffectsBindings as bindings } from './web-order-native-oauth-effects-bindings';
import { nativeOAuthOrderEffectsRecoveryBindings as recovery } from './web-order-native-oauth-effects-recovery-bindings';
import { validJumiaIssuedOrderExpiry } from './web-order-native-oauth-selection';

type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** Resolve only after native ReadyForQuery for this command. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  getTransactionStatus: () => 'I' | 'T' | 'E' | null;
  /** Literal true after synchronous disposition; discard must destroy. */
  dispose: (disposition: Disposition) => boolean;
}>;
type Acquire = (signal: AbortSignal) => Promise<Session | null>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const SYNC = "SET LOCAL synchronous_commit = 'on'";
const ATTEST =
  'SELECT jumia_order_private.attest_native_oauth_order_window(p_request => $1::jsonb) AS result';
const IMPORT =
  'SELECT jumia_order_private.import_native_oauth_order_member_with_cache(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb,p_effect_scope => $7::jsonb) AS result';
const CARRY =
  'SELECT jumia_order_private.record_native_oauth_order_carried_completion(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb,p_effect_scope => $7::jsonb) AS result';
const FINISH =
  'SELECT jumia_order_private.finish_native_oauth_order_window(p_lease => $1::uuid,p_upper => $2::timestamptz) AS result';
const READ_RETAINED =
  'SELECT jumia_order_private.read_retained_native_oauth_order_selection($1::jsonb) AS result';
const READ_BACK =
  'SELECT jumia_order_private.read_back_native_oauth_order_manifest($1::jsonb) AS result';
type Statement =
  | typeof ATTEST
  | typeof IMPORT
  | typeof CARRY
  | typeof FINISH
  | typeof READ_RETAINED
  | typeof READ_BACK;
type Bound<T> = {
  values: readonly string[];
  read: (value: unknown) => T;
};

function scalar(
  result: Result | null,
  command: 'SELECT' | 'SHOW',
  name: 'result' | 'fsync'
): unknown {
  if (
    result?.command !== command ||
    !Array.isArray(result.rows) ||
    result.rows.length !== 1
  )
    throw Error('Invalid native OAuth order result');
  const entry = Object.getOwnPropertyDescriptor(result.rows, '0');
  const row: unknown = entry?.value;
  if (
    !entry?.enumerable ||
    !row ||
    typeof row !== 'object' ||
    Array.isArray(row) ||
    Reflect.ownKeys(row).length !== 1
  )
    throw Error('Invalid native OAuth order result');
  const field = Object.getOwnPropertyDescriptor(row, name);
  if (!field?.enumerable || !Object.hasOwn(field, 'value'))
    throw Error('Invalid native OAuth order result');
  return field.value;
}

function tag(result: Result | null, command: string) {
  return (
    result?.command === command &&
    Array.isArray(result.rows) &&
    result.rows.length === 0
  );
}

function dispose(session: Session, disposition: Disposition) {
  try {
    const received: unknown = session.dispose(disposition);
    if (received === true) return true;
    void Promise.resolve()
      .then(() => received)
      .catch(() => undefined);
  } catch {
    // The driver owns teardown; never dispose twice.
  }
  return false;
}

/** Dormant, owner-only closed native commands. The trusted acquirer must lend
 * an exclusive direct session with no emulation, queue, retry, or multiplex. */
export function createJumiaWebNativeOAuthOrderEffects(acquireSession: Acquire) {
  async function execute<T>(
    sql: Statement,
    prepare: () => Bound<T>,
    signal: AbortSignal
  ) {
    if (signal.aborted) return null;
    const stopped = Promise.withResolvers<null>();
    const cancel = () => stopped.resolve(null);
    signal.addEventListener('abort', cancel, { once: true });
    let session: Session | null = null;
    let disposition: Disposition = 'discard';
    let released = false;
    let value: T;
    try {
      const { values, read } = prepare();
      if (signal.aborted) return null;
      const acquired = acquireSession(signal).then((active) => {
        if (active && signal.aborted) {
          dispose(active, 'discard');
          return null;
        }
        session = active;
        return active;
      });
      const active = await Promise.race([acquired, stopped.promise]);
      if (active?.getTransactionStatus() !== 'I' || signal.aborted) return null;
      const query = async (
        text: string,
        state: 'T' | 'I',
        values?: readonly string[]
      ) => {
        if (signal.aborted) return null;
        const reply = await Promise.race([
          values ? active.query(text, [...values]) : active.query(text),
          stopped.promise,
        ]);
        return !signal.aborted && active.getTransactionStatus() === state
          ? reply
          : null;
      };
      if (
        !tag(await query(BEGIN, 'T'), 'BEGIN') ||
        !tag(await query(SYNC, 'T'), 'SET') ||
        scalar(await query('SHOW fsync', 'T'), 'SHOW', 'fsync') !== 'on'
      )
        return null;
      value = read(scalar(await query(sql, 'T', values), 'SELECT', 'result'));
      if (!tag(await query('COMMIT', 'I'), 'COMMIT') || signal.aborted)
        return null;
      disposition = 'reuse';
    } catch {
      return null;
    } finally {
      signal.removeEventListener('abort', cancel);
      if (session) released = dispose(session, disposition);
    }
    return released && !signal.aborted
      ? Object.freeze({ status: 'committed' as const, value })
      : null;
  }

  return Object.freeze({
    attest: (
      input: Parameters<typeof bindings.attest>[0],
      signal: AbortSignal
    ) => execute(ATTEST, () => bindings.attest(input), signal),
    importOrder: (
      input: Parameters<typeof bindings.importOrder>[0],
      signal: AbortSignal
    ) => execute(IMPORT, () => bindings.importOrder(input), signal),
    recordCarriedCompletion: (
      input: Parameters<typeof bindings.recordCarriedCompletion>[0],
      signal: AbortSignal
    ) => execute(CARRY, () => bindings.recordCarriedCompletion(input), signal),
    finish: (
      input: Parameters<typeof bindings.finish>[0],
      signal: AbortSignal
    ) => execute(FINISH, () => bindings.finish(input), signal),
    async readRetainedSelection(
      input: Parameters<typeof recovery.readRetainedSelection>[0],
      signal: AbortSignal
    ) {
      if (signal.aborted) return null;
      const now = createJumiaDeadlineClock();
      const result = await execute(
        READ_RETAINED,
        () => recovery.readRetainedSelection(input),
        signal
      );
      return result &&
        !signal.aborted &&
        (result.value === null ||
          validJumiaIssuedOrderExpiry(result.value.expiresAt, now()))
        ? result
        : null;
    },
    readBackVerifiedManifest: (
      input: Parameters<typeof recovery.readBackVerifiedManifest>[0],
      signal: AbortSignal
    ) =>
      execute(
        READ_BACK,
        () => recovery.readBackVerifiedManifest(input),
        signal
      ),
  });
}
