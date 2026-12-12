import { expect } from 'vitest';
import { item } from './order-sync.test-helpers';
import { createJumiaWebOrderNativeIssuance } from './web-order-native-issuance';
import { createJumiaWebNativeOAuthOrderEffects } from './web-order-native-oauth-effects';
import { runJumiaWebNativeOAuthOrderPass } from './web-order-native-oauth-pass';
import type { JumiaNativeOAuthOrderSelection } from './web-order-native-oauth-selection';
import { createOrderFixtureSession } from './web-order-recovery-nomination.pg.db.test-helpers';
import {
  checkpoint,
  orderFixture,
} from './web-order-recovery-nomination.pg.test-helpers';

type Selection = JumiaNativeOAuthOrderSelection;
type Ports = Parameters<typeof runJumiaWebNativeOAuthOrderPass>[1];
type Order = Awaited<ReturnType<typeof orderFixture>>['orders'][number];

export const successorCheckpoint = '2004-01-01T12:45:00Z';

export async function createRolloverFixture() {
  const fixture = await orderFixture('oauth');
  const { db, seed, signal } = fixture;
  const [priorOrder, newTemplate] = fixture.orders;
  if (!priorOrder || !newTemplate) throw Error('Missing two-country fixture');
  const newOrder: Order = {
    ...newTemplate,
    createdAt: '2004-01-01T12:41:00Z',
    pendingSince: '2004-01-01T12:41:00Z',
    updatedAt: '2004-01-01T12:42:00Z',
  };
  const reads: string[] = [];
  const lostCarry: string[] = [];

  async function openSuccessor() {
    await fixture.waitForReadBudget();
    const { rows } = await db.query<{ id: string }>(
      `SELECT pg_temp.seal_order_fixture($1::jsonb,'["KE","NG"]'::jsonb) AS id`,
      [JSON.stringify(seed.scope)]
    );
    const observationId = rows[0]?.id;
    if (!observationId || observationId === seed.observationId)
      throw Error('Missing fresh successor observation');
    const { acquireSession } = createOrderFixtureSession();
    const issued = await createJumiaWebOrderNativeIssuance(
      acquireSession
    ).openOAuth(
      { ...fixture.request, observationId, checkpoint: successorCheckpoint },
      signal
    );
    if (!issued) throw Error('Successor issuance did not commit');
    return issued;
  }

  async function run(
    selection: Selection,
    orders: readonly Order[],
    options: {
      changeItem?: boolean;
      loseCarry?: boolean;
      retained?: boolean;
    } = {}
  ) {
    const connection = createOrderFixtureSession();
    const acquireSession: Ports['acquireSession'] = async (signal) => {
      const session = await connection.acquireSession(signal);
      if (!session || !options.loseCarry) return session;
      let sawCarry = false;
      return {
        ...session,
        async query(command, params) {
          if (
            command.includes('record_native_oauth_order_carried_completion(')
          ) {
            expect(params?.[0]).toBe(selection.leaseId);
            sawCarry = true;
          }
          const result = await session.query(command, params);
          if (command === 'COMMIT' && sawCarry && lostCarry.length === 0) {
            expect(result.command).toBe('COMMIT');
            expect(session.getTransactionStatus()).toBe('I');
            lostCarry.push(selection.leaseId);
            throw Error(
              'Fixture discarded an actual carry COMMIT acknowledgment'
            );
          }
          return result;
        },
      };
    };
    const readBack = createJumiaWebNativeOAuthOrderEffects(acquireSession);
    const nominate = {
      status: 'committed',
      mode: options.retained ? 'retained' : 'first',
      selection,
    } as const;
    const sender = fixture.notifier();
    let reserved = 0;
    let consumed = 0;
    let calls = 0;
    const sendVendorRead: Ports['sendVendorRead'] = (url, init) => {
      expect(connection.active).toBe(0);
      expect(init.method).toBe('GET');
      expect(new Headers(init.headers).get('authorization')).toBe(
        'Bearer synthetic.order.socket.bearer'
      );
      const parsed = new URL(url);
      expect(parsed.origin).toBe('https://vendor-api-staging.jumia.com');
      expect(reserved).toBe(++calls);
      expect(consumed).toBe(calls);
      if (parsed.pathname === '/orders') {
        expect(Object.fromEntries(parsed.searchParams)).toEqual({
          updatedAfter: selection.updatedAfter,
          updatedBefore: selection.checkpoint,
          shopId: seed.scope.shopId,
          size: '100',
        });
        reads.push('orders');
        return Promise.resolve(
          Response.json({ orders, isLastPage: true, nextToken: null })
        );
      }
      expect(parsed.pathname).toBe('/orders/items');
      const member = orders.find(
        ({ id }) => id === parsed.searchParams.get('orderId')
      );
      if (!member) throw Error('Unexpected item request');
      expect([...parsed.searchParams.entries()]).toEqual([
        ['orderId', member.id],
      ]);
      reads.push(member.id);
      return Promise.resolve(
        Response.json({
          orderId: member.id,
          orderNumber: member.number,
          items: [
            {
              ...item,
              id: `${member.id}-item`,
              shopId: seed.scope.shopId,
              country: member.country,
              product: {
                ...item.product,
                name:
                  options.changeItem && member.id === priorOrder.id
                    ? 'Changed fixture item'
                    : item.product.name,
              },
            },
          ],
        })
      );
    };
    const result = await runJumiaWebNativeOAuthOrderPass(
      { nomination: nominate, signal },
      {
        acquireSession,
        isCurrentNomination(current, currentSignal) {
          return (
            !currentSignal.aborted &&
            JSON.stringify(current) === JSON.stringify(nominate)
          );
        },
        loadCredential: fixture.loadCredential,
        async reserveVendorSlot(options) {
          expect(connection.active).toBe(0);
          const permit = await fixture.reserveVendorSlot(options);
          if (!permit) return null;
          reserved++;
          return {
            consume() {
              if (!permit.consume()) return false;
              consumed++;
              return true;
            },
          };
        },
        sendVendorRead,
        sendNotification(scope, sendSignal) {
          expect(connection.active).toBe(0);
          return sender(scope, sendSignal);
        },
        readBackNativeOAuthOrderManifest: readBack.readBackVerifiedManifest,
      }
    );
    expect(connection.active).toBe(0);
    expect([reserved, consumed]).toEqual([calls, calls]);
    return result;
  }

  async function physicalEffect(selection: Selection, orderId: string) {
    const { rows } = await db.query<{
      countryCode: string;
      canonicalId: string;
      cacheId: string;
      attemptId: string;
      delivered: boolean;
      effect: string;
      canonical: string;
      cached: string;
      item: string;
      attempt: string;
      delivery: string;
    }>(
      `SELECT e.country_code AS "countryCode",o.id AS "canonicalId",j.id AS "cacheId",
        a.attempt_id AS "attemptId",d.attempt_id IS NOT NULL AS delivered,
        ROW(e.xmin,e.ctid,to_jsonb(e))::text AS effect,
        ROW(o.xmin,o.ctid,to_jsonb(o))::text AS canonical,
        ROW(j.xmin,j.ctid,to_jsonb(j))::text AS cached,
        (SELECT jsonb_agg(ROW(i.xmin,i.ctid,to_jsonb(i))::text ORDER BY i.id)::text
          FROM public.order_items i WHERE i.order_id=o.id) AS item,
        ROW(a.xmin,a.ctid,to_jsonb(a))::text AS attempt,
        ROW(d.xmin,d.ctid,to_jsonb(d))::text AS delivery
        FROM jumia_order_private.native_oauth_order_effect e
        JOIN public.orders o ON o.id=e.canonical_id AND o.merchant_id=e.merchant_id
        JOIN public.jumia_orders j ON j.id=e.cache_id AND j.merchant_id=e.merchant_id
        LEFT JOIN jumia_order_private.native_oauth_notification_attempt a
          ON a.canonical_id=e.canonical_id AND a.lease_id=e.lease_id
        LEFT JOIN jumia_order_private.native_oauth_notification_delivery d ON d.attempt_id=a.attempt_id
        WHERE e.integration_id=$1 AND e.window_id=$2 AND e.lease_id=$3 AND e.order_id=$4`,
      [seed.scope.integrationId, selection.windowId, selection.leaseId, orderId]
    );
    expect(rows.length).toBeLessThanOrEqual(1);
    return rows[0];
  }

  return {
    ...fixture,
    reads,
    lostCarry,
    priorOrder,
    newOrder,
    openSuccessor,
    async readRetained() {
      await fixture.waitForReadBudget();
      const { familyId, ...scope } = seed.scope;
      if (!familyId) throw Error('Missing synthetic OAuth family');
      const { acquireSession } = createOrderFixtureSession();
      const result = await createJumiaWebNativeOAuthOrderEffects(
        acquireSession
      ).readRetainedSelection(
        { ...scope, connectionType: 'oauth', familyId },
        signal
      );
      if (!result?.value) throw Error('Retained nomination was not committed');
      return result.value;
    },
    run,
    physicalEffect,
    async completeFirst() {
      const legacy = await fixture.legacyStamp();
      if (!legacy) throw Error('Missing original legacy row snapshot');
      const first = await fixture.openOAuth();
      expect(await run(first, [priorOrder])).toBe(true);
      expect(await fixture.stored()).toMatchObject({
        completed: checkpoint,
        completedLease: first.leaseId,
        generations: 1,
        windowState: 'finished',
        oauthAttempts: 1,
        oauthDelivered: 1,
      });
      const original = await physicalEffect(first, priorOrder.id);
      expect(original).toMatchObject({ countryCode: 'NG', delivered: true });
      if (!original) throw Error('Missing original physical receipt');
      expect(fixture.sends).toEqual([priorOrder.id]);
      expect(await fixture.countMeteredReads()).toBe(2);
      expect(await fixture.legacyStamp()).toBe(legacy);
      return { first, original, legacy };
    },
    async carry(selection: Selection) {
      const { rows } = await db.query(
        `SELECT k.order_id AS "orderId",k.country_code AS "countryCode",k.origin_window_id AS "originWindowId",
          k.origin_lease_id AS "originLeaseId",k.canonical_id AS "canonicalId",k.cache_id AS "cacheId",
          k.attempt_id AS "attemptId",k.input_sha256=e.input_sha256 AS "digestMatchesOrigin",
          ROW(k.xmin,k.ctid)::text AS stamp
          FROM jumia_order_private.native_oauth_order_carry k
          JOIN jumia_order_private.native_oauth_order_effect e ON e.window_id=k.origin_window_id AND e.order_id=k.order_id
          WHERE k.window_id=$1 AND k.lease_id=$2`,
        [selection.windowId, selection.leaseId]
      );
      return rows;
    },
    async terminal(selection: Selection) {
      const { rows } = await db.query<{ base: boolean; carry: boolean }>(
        `SELECT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_terminal
          WHERE window_id=$1 AND lease_id=$2) AS base,
          EXISTS(SELECT FROM jumia_order_private.native_oauth_order_terminal_carry
          WHERE lease_id=$2 AND octet_length(evidence_sha256)=32) AS carry`,
        [selection.windowId, selection.leaseId]
      );
      return rows[0];
    },
  };
}
