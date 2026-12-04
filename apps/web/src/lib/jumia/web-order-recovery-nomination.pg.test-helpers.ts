import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import { createJumiaWebOrderCommitExecutor } from './web-order-commit-executor';
import { createJumiaWebOrderDurablePorts } from './web-order-durable-ports';
import {
  createJumiaWebOrderNativeIssuance,
  type JumiaNativeOrderSelection,
} from './web-order-native-issuance';
import { createJumiaWebOrderNotificationDelivery } from './web-order-notification-delivery';
import {
  connectFixture,
  createOrderFixtureSession,
  writeSignedSa,
} from './web-order-recovery-nomination.pg.db.test-helpers';
import {
  checkpoint,
  type Mode,
  readOrderFixtureStorage,
  seedOrder,
} from './web-order-recovery-nomination.pg.seed.test-helpers';
import { runJumiaWebOrderSync } from './web-order-sync';
import type { JumiaWebOrderSyncPorts } from './web-order-sync-ports';

export {
  closeOrderFixtures,
  fixtureSocket,
} from './web-order-recovery-nomination.pg.db.test-helpers';
export { checkpoint };

type Alter = 'country' | 'shop' | 'order' | 'item';
type Notify = Parameters<typeof createJumiaWebOrderNotificationDelivery>[0];
type Import = Parameters<JumiaWebOrderSyncPorts['loadCredential']>;
const token = 'synthetic.order.socket.bearer';
const ng = { code: 'NG', name: 'Nigeria', currencyCode: 'NGN' };
const ke = { code: 'KE', name: 'Kenya', currencyCode: 'KES' };

export async function orderFixture(mode: Mode) {
  const db = await connectFixture();
  const waitForReadBudget = () =>
    db.query(
      "SELECT pg_sleep_until(max(admitted_at)+interval '1251 milliseconds') FROM jumia_quota_private.slots"
    );
  await waitForReadBudget();
  const seed = await seedOrder(db, mode);
  const ids = seed.scope;
  const signal = new AbortController().signal;
  const acquisition = createOrderFixtureSession();
  const issuance = createJumiaWebOrderNativeIssuance(
    acquisition.acquireSession
  );
  const request = {
    checkpoint,
    integrationId: ids.integrationId,
    observationId: seed.observationId,
  };
  const reads: string[] = [];
  const sends: string[] = [];
  const slots: string[] = [];
  let consumedSlots = 0;
  const orders = (mode === 'oauth' ? [ng, ke] : [ng]).map((country, n) => ({
    ...order,
    id: `socket-${ids.integrationId}-${country.code}`,
    number: `${ids.integrationId}-${n + 1}`,
    shopIds: [ids.shopId],
    country,
    totalAmount: { value: 250000, currency: country.currencyCode },
    totalAmountLocal: { value: 250000, currency: country.currencyCode },
    createdAt: '2004-01-01T12:35:00Z',
    updatedAt: '2004-01-01T12:36:00.000001Z',
    pendingSince: '2004-01-01T12:35:00Z',
  }));

  async function loadCredential(
    scope: Import[0],
    _signal: Import[1],
    leaseId: string,
    version: string
  ) {
    const { rows } = await db.query<{ id: string }>(
      'SELECT id FROM jumia_order_private.lease WHERE id=$1 AND integration_id=$2 AND revision=$3',
      [leaseId, ids.integrationId, version]
    );
    expect(rows[0]?.id).toBe(leaseId);
    expect(scope).toEqual({
      merchantId: ids.merchantId,
      integrationId: ids.integrationId,
      shopId: ids.shopId,
      environment: 'staging',
      ...(mode === 'self_authorization'
        ? {
            countryCode: 'NG',
            marketplaceKey: 'market-ng',
            authorizationId: ids.authorizationId,
          }
        : {
            countryCode: null,
            marketplaceKey: 'oauth',
            authorizationId: null,
            oauthAuthority: {
              connectionType: 'oauth',
              shopId: ids.shopId,
              familyId: ids.familyId,
              credentialVersion: '1',
              orderCountries: ['KE', 'NG'],
            },
          }),
    });
    expect(version).toBe(ids.grantRevision);
    return {
      scope,
      version,
      accessToken: token,
      tokenExpiresAt: Date.now() + 86_400_000,
    };
  }
  const reserveVendorSlot: JumiaWebOrderSyncPorts['reserveVendorSlot'] =
    async ({ signal }) => {
      if (signal.aborted) return null;
      const id = randomUUID();
      const { rows } = await db.query<{ taken: boolean }>(
        `SELECT jumia_quota_private.take_slot($1,floor(extract(epoch FROM clock_timestamp())),
         floor(extract(epoch FROM clock_timestamp()))+15) AS taken`,
        [id]
      );
      if (rows[0]?.taken !== true) return null;
      slots.push(id);
      let consumed = false;
      return {
        consume() {
          if (consumed || signal.aborted) return false;
          consumed = true;
          consumedSlots++;
          return true;
        },
      };
    };

  function wire(alter?: Alter): JumiaWebOrderSyncPorts['sendVendorRead'] {
    return (url, init) => {
      const parsed = new URL(url);
      expect(parsed.origin).toBe('https://vendor-api-staging.jumia.com');
      expect(init.method).toBe('GET');
      expect(new Headers(init.headers).get('authorization')).toBe(
        `Bearer ${token}`
      );
      expect(slots.length).toBe(reads.length + 1);
      expect(consumedSlots).toBe(reads.length + 1);
      reads.push(parsed.pathname);
      if (parsed.pathname === '/orders') {
        expect(Object.fromEntries(parsed.searchParams)).toEqual({
          updatedAfter: '2004-01-01T12:34:56Z',
          updatedBefore: checkpoint,
          shopId: ids.shopId,
          size: '100',
          ...(mode === 'self_authorization' ? { country: 'NG' } : {}),
        });
        return Promise.resolve(
          Response.json({ orders, isLastPage: true, nextToken: null })
        );
      }
      expect(parsed.pathname).toBe('/orders/items');
      const member = orders.find(
        ({ id }) => id === parsed.searchParams.get('orderId')
      );
      if (!member) throw Error('Unexpected item parent request');
      return Promise.resolve(
        Response.json({
          orderId: alter === 'order' ? `${member.id}-peer` : member.id,
          orderNumber: member.number,
          items: [
            {
              ...item,
              id: `${member.id}-item`,
              shopId: alter === 'shop' ? randomUUID() : ids.shopId,
              country:
                alter === 'country'
                  ? member.country.code === 'NG'
                    ? ke
                    : ng
                  : member.country,
              product: {
                ...item.product,
                name:
                  alter === 'item' ? 'Changed fixture item' : item.product.name,
              },
            },
          ],
        })
      );
    };
  }

  function notifier(unknown = false): Notify['sendNotification'] {
    return async ({ leaseId, jumiaOrderId, canonicalId }) => {
      const statement =
        mode === 'oauth'
          ? 'SELECT canonical_id AS canonical FROM jumia_order_private.native_oauth_notification_attempt WHERE lease_id=$1 AND order_id=$2'
          : 'SELECT baci_order_id AS canonical FROM jumia_order_private.notification_receipt WHERE attempt_lease_id=$1 AND order_id=$2';
      const { rows } = await db.query<{ canonical: string }>(statement, [
        leaseId,
        jumiaOrderId,
      ]);
      expect(rows).toEqual([{ canonical: canonicalId }]);
      sends.push(jumiaOrderId);
      return !unknown;
    };
  }
  const claim = createJumiaWebOrderNotificationDelivery({
    write_jumia_order_scheduler_notification(operation, args, signal) {
      return writeSignedSa(
        {
          operation,
          lease: args.p_lease_id,
          order: args.p_order_id,
          canonical: args.p_baci_order_id,
          attempt: args.p_attempt_id,
        },
        signal
      );
    },
    sendNotification: notifier(),
  });

  const countMeteredReads = async () => {
    const { rows } = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM jumia_quota_private.slots WHERE jti=ANY($1::uuid[])',
      [slots]
    );
    return rows[0]?.n;
  };
  return {
    db,
    seed,
    reads,
    sends,
    orders,
    signal,
    ...readOrderFixtureStorage(db, ids.integrationId),
    waitForReadBudget,
    countMeteredReads,
    loadCredential,
    reserveVendorSlot,
    wire,
    notifier,
    request,
    async openSa() {
      const result = await issuance.open(request, signal);
      if (!result)
        throw Error('SA fixture did not acquire an exact native generation');
      return result;
    },
    async openOAuth() {
      const result = await issuance.openOAuth(request, signal);
      if (!result)
        throw Error('OAuth fixture did not acquire an exact issued generation');
      return result;
    },
    runSa(selection: JumiaNativeOrderSelection) {
      return runJumiaWebOrderSync(
        { environment: 'staging', signal },
        {
          ...createJumiaWebOrderDurablePorts(
            createJumiaWebOrderCommitExecutor(acquisition.acquireSession)
          ),
          selectActiveIntegrations: async () => [selection],
          loadCredential,
          reserveVendorSlot,
          sendVendorRead: wire(),
          claimOrderNotification: claim,
          async write_jumia_order_scheduler_cache(
            { p_lease_id, p_cache },
            signal
          ) {
            if (!p_cache.baci_order_id) return false;
            return (
              (await writeSignedSa(
                {
                  operation: 'cache',
                  lease: p_lease_id,
                  order: p_cache.jumia_order_id,
                  canonical: p_cache.baci_order_id,
                  cache: p_cache,
                },
                signal
              )) === true
            );
          },
        }
      );
    },
  };
}
