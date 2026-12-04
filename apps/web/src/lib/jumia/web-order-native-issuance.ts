import 'server-only';
import { z } from 'zod';
import {
  type JumiaNativeOAuthOrderSelection,
  parseJumiaNativeOAuthOrderSelection,
} from './web-order-native-oauth-selection';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
  validJumiaIssuedOrderRange,
} from './web-order-sync-selection';

type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** The exact command result, resolved after native ReadyForQuery. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  getTransactionStatus: () => 'I' | 'T' | 'E' | null;
  /** True only when the requested disposition was performed. Discard must
   * destroy the physical session instead of returning it to a pool. */
  dispose: (disposition: Disposition) => boolean;
}>;
type Acquire = (signal: AbortSignal) => Promise<Session | null>;

const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const DURABILITY = "SET LOCAL synchronous_commit = 'on'";
const OPEN =
  'SELECT jumia_order_private.open_native_order_selection(p_integration => $1::uuid,p_observation => $2::uuid,p_upper => $3::timestamptz) AS result';
const OPEN_OAUTH =
  'SELECT jumia_order_private.open_native_oauth_order_selection(p_integration => $1::uuid,p_observation => $2::uuid,p_upper => $3::timestamptz) AS result';
const RENEW =
  'SELECT jumia_order_private.renew_native_order_selection(p_window => $1::uuid,p_old_lease => $2::uuid,p_observation => $3::uuid) AS result';
const CONTRACT =
  'SELECT jumia_order_private.contract_native_order_selection(p_window => $1::uuid,p_old_lease => $2::uuid,p_observation => $3::uuid) AS result';

const uuid = z.custom<string>(isJumiaOrderUuid);
const utcSecond = z.iso.datetime({ precision: 0 });
const marketKey = z.custom<string>(
  (value) =>
    isBoundedJumiaStorageKey(value) &&
    !['default', 'oauth'].includes(value.toLowerCase())
);
const openRequest = z.strictObject({
  integrationId: uuid,
  observationId: uuid,
  checkpoint: utcSecond,
});
const generationRequest = z.strictObject({
  windowId: uuid,
  priorLeaseId: uuid,
  observationId: uuid,
});
const receipt = z
  .strictObject({
    windowId: uuid,
    leaseId: uuid,
    credentialVersion: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/)
      .refine((value) => value.length < 19 || value <= '9223372036854775807'),
    priorCursor: utcSecond,
    updatedAfter: utcSecond,
    checkpoint: utcSecond,
    expiresAt: z.int().positive(),
    environment: z.enum(['staging', 'production']),
    row: z
      .strictObject({
        id: uuid,
        merchant_id: uuid,
        shop_id: uuid,
        country_code: z.literal('NG'),
        marketplace_key: marketKey,
        connection_method: z.literal('self_authorization'),
        jumia_authorization_id: uuid,
        sync_config: z
          .strictObject({
            orders: z.literal(true).optional(),
            stock: z.boolean().optional(),
          })
          .readonly(),
        platform: z.literal('jumia'),
        is_active: z.literal(true),
      })
      .readonly(),
  })
  .readonly();

export type JumiaNativeOrderSelection = z.infer<typeof receipt>;
type Selection = JumiaNativeOrderSelection | JumiaNativeOAuthOrderSelection;
type OpenRequest = Readonly<z.input<typeof openRequest>>;
type SelfAuthorizationSql = typeof OPEN | typeof RENEW | typeof CONTRACT;
type Issuance = Readonly<{
  sql: SelfAuthorizationSql | typeof OPEN_OAUTH;
  values: [string, string, string];
  matches: (receipt: Selection) => boolean;
}>;

function snapshotOpen(args: OpenRequest): Omit<Issuance, 'sql'> {
  const { integrationId, observationId, checkpoint } = openRequest.parse(args);
  return {
    values: [integrationId, observationId, checkpoint],
    matches: (value) =>
      value.row.id === integrationId &&
      value.checkpoint === checkpoint &&
      value.windowId === value.leaseId,
  };
}

function unconfirmed() {
  return new Error('Jumia native order issuance transaction unconfirmed');
}

function singleDataField(
  response: Result | null,
  command: 'SELECT' | 'SHOW',
  key: 'result' | 'fsync'
): unknown {
  if (
    response?.command !== command ||
    !Array.isArray(response.rows) ||
    response.rows.length !== 1
  )
    throw unconfirmed();
  const row: unknown = response.rows[0];
  if (
    row === null ||
    typeof row !== 'object' ||
    Array.isArray(row) ||
    Reflect.ownKeys(row).length !== 1
  )
    throw unconfirmed();
  const field = Object.getOwnPropertyDescriptor(row, key);
  if (!field || !Object.hasOwn(field, 'value')) throw unconfirmed();
  return field.value;
}

function hasTag(response: Result | null, command: 'BEGIN' | 'SET' | 'COMMIT') {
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
    // Drain a nonconforming promise/thenable without awaiting its result or
    // accepting any late release as a synchronous disposition.
    void Promise.resolve()
      .then(() => acknowledged)
      .catch(() => undefined);
    return false;
  } catch {
    // The driver owns teardown. Never release a session twice.
    return false;
  }
}

/** Dormant fixed-operation adapter. The trusted acquirer must lend one
 * exclusive direct session that neither multiplexes nor retries commands. */
export function createJumiaWebOrderNativeIssuance(acquireSession: Acquire) {
  function issue(
    snapshot: () => Issuance & { sql: SelfAuthorizationSql },
    signal: AbortSignal
  ): Promise<JumiaNativeOrderSelection | null>;
  function issue(
    snapshot: () => Issuance & { sql: typeof OPEN_OAUTH },
    signal: AbortSignal
  ): Promise<JumiaNativeOAuthOrderSelection | null>;
  async function issue(
    snapshot: () => Issuance,
    signal: AbortSignal
  ): Promise<Selection | null> {
    if (signal.aborted) throw unconfirmed();
    const aborted = Promise.withResolvers<null>();
    const cancel = () => aborted.resolve(null);
    signal.addEventListener('abort', cancel, { once: true });
    let session: Session | null = null;
    let disposition: Disposition = 'discard';
    let disposed = false;
    let value: Selection | null;
    try {
      const { sql, values, matches } = snapshot();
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
        active.getTransactionStatus() !== 'T' ||
        singleDataField(fsync, 'SHOW', 'fsync') !== 'on'
      )
        throw unconfirmed();
      const selected = await query(sql, values);
      if (active.getTransactionStatus() !== 'T') throw unconfirmed();
      const projected = singleDataField(selected, 'SELECT', 'result');
      value =
        projected === null
          ? null
          : sql === OPEN_OAUTH
            ? parseJumiaNativeOAuthOrderSelection(projected)
            : receipt.parse(projected);
      if (projected !== null && value === null) throw unconfirmed();
      const now = Date.now();
      if (
        value &&
        (!matches(value) ||
          !validJumiaIssuedOrderRange(
            value.priorCursor,
            value.updatedAfter,
            value.checkpoint,
            now
          ) ||
          value.expiresAt <= now ||
          value.expiresAt - now > 5 * 60_000)
      )
        throw unconfirmed();

      // Even an expected SQL NULL needs the exact native commit disposition.
      const committed = await query('COMMIT');
      if (
        !hasTag(committed, 'COMMIT') ||
        active.getTransactionStatus() !== 'I' ||
        signal.aborted
      )
        throw unconfirmed();
      disposition = 'reuse';
    } catch {
      // A lost acknowledgement is not a reason for readback, rollback or retry
      // on the connection. Its default disposition is physical discard.
      throw unconfirmed();
    } finally {
      signal.removeEventListener('abort', cancel);
      if (session) disposed = dispose(session, disposition);
    }
    if (!disposed || signal.aborted || (value && value.expiresAt <= Date.now()))
      throw unconfirmed();
    return value;
  }

  return {
    open: (args: OpenRequest, signal: AbortSignal) =>
      issue(() => ({ ...snapshotOpen(args), sql: OPEN }), signal),
    openOAuth: (args: OpenRequest, signal: AbortSignal) =>
      issue(() => ({ ...snapshotOpen(args), sql: OPEN_OAUTH }), signal),
    renew: (
      args: Readonly<z.input<typeof generationRequest>>,
      signal: AbortSignal
    ) =>
      issue(() => {
        const { windowId, priorLeaseId, observationId } =
          generationRequest.parse(args);
        return {
          sql: RENEW,
          values: [windowId, priorLeaseId, observationId],
          matches: (value) =>
            value.windowId === windowId && value.leaseId !== priorLeaseId,
        };
      }, signal),
    contract: (
      args: Readonly<z.input<typeof generationRequest>>,
      signal: AbortSignal
    ) =>
      issue(() => {
        const { windowId, priorLeaseId, observationId } =
          generationRequest.parse(args);
        return {
          sql: CONTRACT,
          values: [windowId, priorLeaseId, observationId],
          matches: (value) =>
            value.windowId === value.leaseId &&
            value.windowId !== windowId &&
            value.windowId !== priorLeaseId,
        };
      }, signal),
  };
}
