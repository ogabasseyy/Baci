import 'server-only';
import { createJumiaWebOrderCommitExecutor } from './web-order-commit-executor';
import { createJumiaWebOrderExpoSettlement } from './web-order-expo-settlement';
import { createJumiaWebOrderNotificationDelivery } from './web-order-notification-delivery';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-sync-selection';

type DeliveryPorts = Parameters<
  typeof createJumiaWebOrderNotificationDelivery
>[0];
type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** Resolve only once this command's native ReadyForQuery has arrived. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  getTransactionStatus: () => 'I' | 'T' | 'E' | null;
  /** True only after synchronous release or physical destruction; never pool
   * a discarded session. */
  dispose: (disposition: Disposition) => boolean;
}>;
type Acquire = (signal: AbortSignal) => Promise<Session | null>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const DURABILITY = "SET LOCAL synchronous_commit = 'on'";
const CLAIM =
  'SELECT jumia_order_private.claim_native_oauth_order_notification(p_lease => $1::uuid,p_order => $2::text,p_canonical => $3::uuid) AS result';
const CONFIRM =
  'SELECT jumia_order_private.confirm_native_oauth_order_notification(p_lease => $1::uuid,p_order => $2::text,p_canonical => $3::uuid,p_attempt => $4::uuid) AS result';
const MAX_LEASE_MS = 5 * 60_000;

function unconfirmed() {
  return Error('Jumia native OAuth notification transaction unconfirmed');
}

function realUuid(value: unknown): value is string {
  return (
    isJumiaOrderUuid(value) &&
    value !== '00000000-0000-0000-0000-000000000000' &&
    value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
  );
}

function data(value: object, key: string): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field?.enumerable && Object.hasOwn(field, 'value')
    ? field.value
    : undefined;
}

function isRecord(value: unknown): value is object {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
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
    throw unconfirmed();
  const row = result.rows[0];
  if (!isRecord(row) || Reflect.ownKeys(row).length !== 1) throw unconfirmed();
  return data(row, column);
}

function receipt(value: unknown, isClaim: boolean) {
  if (value === null) return null;
  if (!isRecord(value)) throw unconfirmed();
  const status = data(value, 'status');
  const keys = Reflect.ownKeys(value).length;
  if (status === 'delivered' && keys === 1) return Object.freeze({ status });
  if (isClaim && status === 'claimed' && keys === 3) {
    const attemptId = data(value, 'attemptId');
    const expiresAt = data(value, 'expiresAt');
    const now = Date.now();
    if (
      realUuid(attemptId) &&
      typeof expiresAt === 'number' &&
      Number.isSafeInteger(expiresAt) &&
      expiresAt > now &&
      expiresAt - now <= MAX_LEASE_MS
    )
      return Object.freeze({ status, attemptId, expiresAt });
  }
  throw unconfirmed();
}

function hasTag(result: Result | null, command: string) {
  return (
    result?.command === command &&
    Array.isArray(result.rows) &&
    result.rows.length === 0
  );
}

function dispose(session: Session, disposition: Disposition) {
  try {
    const acknowledged: unknown = session.dispose(disposition);
    if (acknowledged === true) return true;
    // Keep malformed async acknowledgments from escaping the native boundary.
    void Promise.resolve()
      .then(() => acknowledged)
      .catch(() => undefined);
  } catch {
    // The acquirer owns teardown; never dispose the same session twice.
  }
  return false;
}

/** Dormant adapter for reserved owner-private operations. The acquirer lends
 * one exclusive direct session per transaction, with no queued work, retries,
 * emulated status, or public/signed fallback. */
export function createJumiaWebNativeOAuthOrderNotification(
  acquireSession: Acquire,
  sendNotification: DeliveryPorts['sendNotification'],
  loadExpoWork?: Parameters<typeof createJumiaWebOrderExpoSettlement>[1],
  requireCurrent?: () => void
) {
  const write: DeliveryPorts['write_jumia_order_scheduler_notification'] =
    async (op, args, signal) => {
      if (signal.aborted) throw unconfirmed();
      const { p_lease_id, p_order_id, p_baci_order_id, p_attempt_id } = args;
      const isClaim = op === 'notification_claim';
      if (
        !realUuid(p_lease_id) ||
        !isBoundedJumiaStorageKey(p_order_id) ||
        !realUuid(p_baci_order_id)
      )
        throw unconfirmed();
      const values = [p_lease_id, p_order_id, p_baci_order_id];
      if (isClaim) {
        if (p_attempt_id !== null) throw unconfirmed();
      } else {
        if (op !== 'notification_confirm' || !realUuid(p_attempt_id))
          throw unconfirmed();
        values.push(p_attempt_id);
      }

      const interrupted = Promise.withResolvers<null>();
      const cancel = () => interrupted.resolve(null);
      signal.addEventListener('abort', cancel, { once: true });
      let session: Session | null = null;
      let disposition: Disposition = 'discard';
      let disposed = false;
      let result: ReturnType<typeof receipt>;
      try {
        if (signal.aborted) throw unconfirmed();
        const acquisition = acquireSession(signal).then((acquired) => {
          if (acquired && signal.aborted) {
            dispose(acquired, 'discard');
            return null;
          }
          session = acquired;
          return acquired;
        });
        const active = await Promise.race([acquisition, interrupted.promise]);
        if (active?.getTransactionStatus() !== 'I' || signal.aborted)
          throw unconfirmed();
        const query = (sql: string, values?: unknown[]) => {
          if (signal.aborted) throw unconfirmed();
          return Promise.race([
            values ? active.query(sql, values) : active.query(sql),
            interrupted.promise,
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
          active.getTransactionStatus() !== 'T' ||
          scalar(fsync, 'SHOW', 'fsync') !== 'on'
        )
          throw unconfirmed();
        const selected = await query(isClaim ? CLAIM : CONFIRM, values);
        if (active.getTransactionStatus() !== 'T') throw unconfirmed();
        result = receipt(scalar(selected, 'SELECT', 'result'), isClaim);
        // A known SQL NULL also needs a confirmed disposition.
        const committed = await query('COMMIT');
        if (
          !hasTag(committed, 'COMMIT') ||
          active.getTransactionStatus() !== 'I' ||
          signal.aborted
        )
          throw unconfirmed();
        disposition = 'reuse';
      } catch {
        throw unconfirmed();
      } finally {
        signal.removeEventListener('abort', cancel);
        if (session) disposed = dispose(session, disposition);
      }
      if (!disposed || signal.aborted) throw unconfirmed();
      return result;
    };

  return createJumiaWebOrderNotificationDelivery({
    write_jumia_order_scheduler_notification: write,
    sendNotification,
    expoTerminal: loadExpoWork
      ? createJumiaWebOrderExpoSettlement(
          createJumiaWebOrderCommitExecutor(async (signal) => {
            const session = await acquireSession(signal);
            return (
              session && {
                query: (sql, values) => session.query(sql, values),
                getTransactionStatus: () => session.getTransactionStatus(),
                dispose: (disposition) => {
                  if (session.dispose(disposition) !== true)
                    throw unconfirmed();
                },
              }
            );
          }),
          loadExpoWork,
          requireCurrent
        )
      : undefined,
  });
}
