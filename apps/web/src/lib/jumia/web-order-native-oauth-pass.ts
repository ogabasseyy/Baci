import 'server-only';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { JUMIA_ORDER_READ_SPACING_MS } from './jumia-order-read-spacing';
import { discardJumiaPreflightBody } from './jumia-preflight-bounded-json';
import { getOrderItems } from './orders';
import { createJumiaWebNativeOAuthOrderEffects } from './web-order-native-oauth-effects';
import { createJumiaWebNativeOAuthOrderNotification } from './web-order-native-oauth-notification';
import {
  type JumiaNativeOAuthOrderSelection,
  parseJumiaNativeOAuthOrderSelection,
} from './web-order-native-oauth-selection';
import { settleJumiaClaimOnce } from './web-order-notification-delivery';
import {
  isExactJumiaWebOrderScope,
  isJumiaNativeOrderBearer,
  type JumiaWebOrderCredentialScope,
} from './web-order-sync-credential';
import type { JumiaWebOrderSyncPorts } from './web-order-sync-ports';
import { createJumiaWebOrderSyncTransport } from './web-order-sync-transport';
import {
  type AttestJumiaOrderWindow,
  getAttestedJumiaWindowOrders,
} from './web-order-sync-window';

type Nomination = Readonly<{
  status: 'committed';
  mode: 'first' | 'retained';
  selection: JumiaNativeOAuthOrderSelection;
}>;
type NotificationArgs = Parameters<
  typeof createJumiaWebNativeOAuthOrderNotification
>;
type Ports = Pick<
  JumiaWebOrderSyncPorts,
  'loadCredential' | 'reserveVendorSlot' | 'sendVendorRead'
> &
  Readonly<{
    loadExpoWork?: NotificationArgs[2];
    acquireSession: Parameters<typeof createJumiaWebNativeOAuthOrderEffects>[0];
    /** Trusted synchronous ownership/revocation check for this nomination;
     * not an I/O operation or a second database lease decision. */
    isCurrentNomination: (
      nomination: Nomination,
      signal: AbortSignal
    ) => boolean;
    sendNotification: NotificationArgs[1];
    /** Fixed 207000 read-only command adapter; only confirmed COMMIT wrappers. */
    readBackNativeOAuthOrderManifest: AttestJumiaOrderWindow;
  }>;

function fields<K extends string>(
  value: unknown,
  names: readonly K[]
): Partial<Record<K, unknown>> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Reflect.ownKeys(value).length !== names.length
  )
    return null;
  const read: Partial<Record<K, unknown>> = {};
  for (const name of names) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value'))
      return null;
    read[name] = descriptor.value;
  }
  return read;
}

function nominationFrom(input: unknown): Nomination | null {
  const record = fields(input, ['status', 'mode', 'selection']);
  if (
    record?.status !== 'committed' ||
    (record.mode !== 'first' && record.mode !== 'retained')
  )
    return null;
  const selection = parseJumiaNativeOAuthOrderSelection(record.selection);
  // The 200000 opener and 206000 reader only nominate this original generation.
  if (!selection || selection.windowId !== selection.leaseId) return null;
  return Object.freeze({ status: 'committed', mode: record.mode, selection });
}

function committedValue(input: unknown): unknown {
  const record = fields(input, ['status', 'value']);
  return record?.status === 'committed' ? record.value : null;
}

/** One dormant owner-selected OAuth pass. No selection, renewal, signed
 * fallback, legacy cursor/cache, or provider writer is available here. */
export async function runJumiaWebNativeOAuthOrderPass(
  input: Readonly<{ nomination: unknown; signal: AbortSignal }>,
  ports: Ports
) {
  const clock = createJumiaDeadlineClock();
  const end = new AbortController();
  const stopped = Symbol('Held native OAuth order pass');
  const signal = AbortSignal.any([input.signal, end.signal]);
  const interrupted = Promise.withResolvers<typeof stopped>();
  const cancel = () => interrupted.resolve(stopped);
  signal.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    if (signal.aborted) return false;
    const nomination = nominationFrom(input.nomination);
    if (!nomination) return false;
    const { selection, mode } = nomination;
    const { row, leaseId, credentialVersion, checkpoint, expiresAt } =
      selection;
    const remaining = Math.floor(expiresAt - clock());
    if (remaining < 1) return false;
    timer = setTimeout(() => end.abort(), remaining);
    const requireCurrent = () => {
      if (
        signal.aborted ||
        clock() >= expiresAt ||
        ports.isCurrentNomination(nomination, signal) !== true ||
        signal.aborted ||
        clock() >= expiresAt
      ) {
        end.abort();
        throw stopped;
      }
    };
    async function awaitCurrent<T>(start: () => Promise<T>): Promise<T> {
      requireCurrent();
      const value = await Promise.race([start(), interrupted.promise]);
      if (value === stopped) throw stopped;
      requireCurrent();
      return value;
    }
    const scope: JumiaWebOrderCredentialScope = Object.freeze({
      merchantId: row.merchant_id,
      integrationId: row.id,
      shopId: row.shop_id,
      countryCode: null,
      marketplaceKey: 'oauth',
      authorizationId: null,
      environment: selection.environment,
      oauthAuthority: selection.oauthAuthority,
    });
    const loaded = await awaitCurrent(() =>
      ports.loadCredential(scope, signal, leaseId, credentialVersion)
    );
    if (!loaded) return false;
    const { accessToken, tokenExpiresAt, version, scope: loadedScope } = loaded;
    if (
      version !== credentialVersion ||
      !isExactJumiaWebOrderScope(scope, loadedScope) ||
      !Number.isSafeInteger(tokenExpiresAt) ||
      !isJumiaNativeOrderBearer(accessToken)
    )
      return false;
    const makeClient = createJumiaWebOrderSyncTransport(
      selection.environment,
      signal,
      {
        async reserveVendorSlot(options) {
          const permit = await awaitCurrent(() => {
            options.signal.throwIfAborted();
            return ports.reserveVendorSlot(options);
          });
          if (!permit) return null;
          return {
            consume() {
              requireCurrent();
              options.signal.throwIfAborted();
              return permit.consume();
            },
          };
        },
        async sendVendorRead(url, options) {
          requireCurrent();
          options.signal?.throwIfAborted();
          const response = await ports.sendVendorRead(url, options);
          try {
            requireCurrent();
            options.signal?.throwIfAborted();
            return response;
          } catch (error) {
            discardJumiaPreflightBody(response.body);
            throw error;
          }
        },
      }
    );
    const client = makeClient({ accessToken, tokenExpiresAt, version, scope });
    const acquire: Ports['acquireSession'] = async (sessionSignal) => {
      requireCurrent();
      const session = await ports.acquireSession(sessionSignal);
      if (!session) return null;
      // Let the native boundary see/discard a late loan. Guard every command,
      // including COMMIT, without running any other I/O in its transaction.
      return {
        getTransactionStatus: () => session.getTransactionStatus(),
        dispose: (disposition) => session.dispose(disposition),
        query: (command, values) =>
          awaitCurrent(async () => {
            sessionSignal.throwIfAborted();
            const result = await (values
              ? session.query(command, values)
              : session.query(command));
            sessionSignal.throwIfAborted();
            return result;
          }),
      };
    };
    const effects = createJumiaWebNativeOAuthOrderEffects(acquire);
    const claim = createJumiaWebNativeOAuthOrderNotification(
      acquire,
      (notification, notifySignal) =>
        awaitCurrent(() => {
          notifySignal.throwIfAborted();
          return ports.sendNotification(notification, notifySignal);
        }),
      ports.loadExpoWork,
      requireCurrent
    );
    const binding = {
      leaseId,
      scope,
      credentialVersion,
      priorCursor: selection.priorCursor,
      updatedAfter: selection.updatedAfter,
      updatedBefore: checkpoint,
    };
    const attest =
      mode === 'first'
        ? effects.attest
        : ports.readBackNativeOAuthOrderManifest;
    let manifest: Parameters<AttestJumiaOrderWindow>[0]['members'] = [];
    const orders = await awaitCurrent(() =>
      getAttestedJumiaWindowOrders({
        client,
        binding,
        signal,
        requireLive: requireCurrent,
        async attest(window, attestSignal) {
          manifest = window.members;
          return committedValue(
            await awaitCurrent(() => attest(window, attestSignal))
          );
        },
      })
    );
    if (
      !orders ||
      orders.length !== manifest.length ||
      (orders.length > 1 &&
        clock() + (orders.length - 1) * JUMIA_ORDER_READ_SPACING_MS >=
          expiresAt)
    )
      return false;
    for (const [index, { order, countryCode, status }] of orders.entries()) {
      const member = manifest[index];
      if (!member || !countryCode || member.countryCode !== countryCode)
        return false;
      const sample = {
        scope,
        leaseId,
        order,
        member: { ...member, countryCode },
        itemsSample: await awaitCurrent(() => getOrderItems(client, order.id)),
      };
      if (status === 'completed') {
        const carried = await awaitCurrent(() =>
          effects.recordCarriedCompletion(
            { ...sample, member: { ...sample.member, status } },
            signal
          )
        );
        if (committedValue(carried) !== true) return false;
        continue;
      }
      const imported = await awaitCurrent(() =>
        effects.importOrder(sample, signal)
      );
      const canonical =
        imported?.status === 'committed' ? imported.value : null;
      if (!canonical) return false;
      const delivery = await awaitCurrent(() =>
        claim(leaseId, order.id, canonical.canonicalId, signal)
      );
      if (!(await awaitCurrent(() => settleJumiaClaimOnce(delivery, signal))))
        return false;
    }
    const finished = await awaitCurrent(() =>
      effects.finish({ leaseId, updatedBefore: checkpoint }, signal)
    );
    return finished?.status === 'committed' && finished.value === true;
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    end.abort();
    signal.removeEventListener('abort', cancel);
  }
}
