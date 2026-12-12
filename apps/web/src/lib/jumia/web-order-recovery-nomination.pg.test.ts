import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkpoint,
  closeOrderFixtures,
  fixtureSocket,
  orderFixture,
} from './web-order-recovery-nomination.pg.test-helpers';

vi.mock('@/env', () => ({}));

afterEach(closeOrderFixtures);

describe.skipIf(!fixtureSocket)(
  'dormant nominated order recovery on PG17',
  () => {
    it('Self Authorization uses the real signed cache and notification and private checkpoint', async () => {
      const fixture = await orderFixture('self_authorization');
      const selection = await fixture.openSa();
      const legacy = await fixture.legacyStamp();
      expect(await fixture.runSa(selection)).toEqual({
        failed: false,
        stockHeld: 0,
      });
      const actual = await fixture.stored();
      expect(actual).toMatchObject({
        completed: checkpoint,
        completedLease: selection.leaseId,
        windowState: 'finished',
        imports: 1,
        caches: 1,
        items: 1,
        attempts: 1,
        delivered: 1,
        manifests: [{ orderId: fixture.orders[0]?.id, country: null }],
      });
      expect(fixture.reads).toEqual(['/orders', '/orders/items']);
      expect(fixture.sends).toEqual([fixture.orders[0]?.id]);
      expect(await fixture.countMeteredReads()).toBe(2);
      expect(await fixture.legacyStamp()).toBe(legacy);

      const { rows } = await fixture.db.query<{ present: boolean }>(
        "SELECT to_regclass('jumia_order_private.native_oauth_notification_attempt') IS NOT NULL AS present"
      );
      expect(actual.oauthLedgerPresent).toBe(rows[0]?.present);
      if (rows[0]?.present) {
        expect(actual).toMatchObject({ oauthAttempts: 0, oauthDelivered: 0 });
        // A disposable negative control: this observer must see a real
        // opposite-mode effect for its own scope, but never other tenants.
        await fixture.db.query('BEGIN');
        try {
          await fixture.db.query(
            `WITH seeded AS (
               INSERT INTO jumia_order_private.native_oauth_notification_attempt(
                 environment,merchant_id,shop_id,order_id,integration_id,family_id,window_id,
                 lease_id,country_code,canonical_id,cache_id,attempt_id,attempted_at,attempt_expires_at)
               SELECT l.environment,CASE WHEN peer THEN gen_random_uuid() ELSE l.merchant_id END,
                 l.shop_id::uuid,j.jumia_order_id,l.integration_id,gen_random_uuid(),l.work_window_id,
                 l.id,'NG',j.baci_order_id,j.id,gen_random_uuid(),clock_timestamp(),clock_timestamp()+interval '1 second'
               FROM jumia_order_private.lease l JOIN public.jumia_orders j ON j.merchant_id=l.merchant_id
               CROSS JOIN (VALUES(false),(true)) p(peer) WHERE l.id=$1 RETURNING attempt_id
             )
             INSERT INTO jumia_order_private.native_oauth_notification_delivery(attempt_id,delivered_at)
             SELECT attempt_id,clock_timestamp() FROM seeded`,
            [selection.leaseId]
          );
          expect(await fixture.stored()).toMatchObject({
            oauthAttempts: 1,
            oauthDelivered: 1,
          });
        } finally {
          await fixture.db.query('ROLLBACK');
        }
        expect(await fixture.stored()).toMatchObject({
          oauthAttempts: 0,
          oauthDelivered: 0,
        });
      } else {
        expect(actual).toMatchObject({
          oauthAttempts: null,
          oauthDelivered: null,
        });
      }
    });

    it('OAuth commits both observed countries with exact effects and one send each', async () => {
      const { oauthOrderFixture } = await import(
        './web-order-recovery-nomination.pg.oauth.test-helpers'
      );
      const fixture = await oauthOrderFixture();
      const selected = await fixture.openOAuth();
      const legacy = await fixture.legacyStamp();
      expect(selected.oauthAuthority.orderCountries).toEqual(['KE', 'NG']);
      expect(await fixture.run(selected)).toBe(true);
      expect(await fixture.stored()).toMatchObject({
        completed: checkpoint,
        completedLease: selected.leaseId,
        windowState: 'finished',
        imports: 2,
        caches: 2,
        items: 2,
        attempts: 0,
        delivered: 0,
        oauthAttempts: 2,
        oauthDelivered: 2,
      });
      expect(await fixture.fingerprints()).toMatchObject(
        [fixture.orders[1], fixture.orders[0]].map((order) => ({
          orderId: order?.id,
          country: order?.country.code,
          shopId: selected.oauthAuthority.shopId,
          familyId: selected.oauthAuthority.familyId,
          delivered: true,
        }))
      );
      expect(fixture.sends).toEqual(fixture.orders.map(({ id }) => id));
      expect(fixture.reads).toEqual([
        '/orders',
        '/orders/items',
        '/orders/items',
      ]);
      expect(await fixture.countMeteredReads()).toBe(3);
      expect(await fixture.legacyStamp()).toBe(legacy);
    });

    it('OAuth lost issuance acknowledgment cannot issue another generation or mint effects', async () => {
      const { oauthOrderFixture } = await import(
        './web-order-recovery-nomination.pg.oauth.test-helpers'
      );
      const fixture = await oauthOrderFixture();
      await fixture.discardAdmission();
      expect(fixture.reads).toHaveLength(0);
      const retained = await fixture.readRetained();
      if (!retained) throw Error('Missing exact retained issued selection');
      expect(retained.windowId).toBe(retained.leaseId);
      expect(await fixture.run(retained, { mode: 'retained' })).toBe(false);
      expect(await fixture.readRetained()).toEqual(retained);
      expect(await fixture.stored()).toMatchObject({
        completed: null,
        generations: 1,
        imports: 0,
        caches: 0,
        oauthAttempts: 0,
        manifests: [],
      });
      expect(fixture.sends).toHaveLength(0);
    });

    it.each([
      'claim',
      'sender',
    ] as const)('OAuth unknown %s cannot send again or advance', async (unconfirmed) => {
      const { oauthOrderFixture } = await import(
        './web-order-recovery-nomination.pg.oauth.test-helpers'
      );
      const fixture = await oauthOrderFixture();
      const selected = await fixture.openOAuth();
      expect(
        await fixture.run(
          selected,
          unconfirmed === 'claim' ? { loss: 'claim' } : { unknownSend: true }
        )
      ).toBe(false);
      const before = await fixture.fingerprints();
      expect(before).toMatchObject([{ delivered: false }]);
      const retained = await fixture.readRetained();
      if (!retained) throw Error('Missing retained pending selection');
      expect(retained).toEqual(selected);
      expect(await fixture.run(retained, { mode: 'retained' })).toBe(false);
      expect(await fixture.fingerprints()).toEqual(before);
      expect(await fixture.stored()).toMatchObject({
        completed: null,
        imports: 1,
        caches: 1,
        oauthAttempts: 1,
        oauthDelivered: 0,
      });
      expect(fixture.sends).toHaveLength(unconfirmed === 'claim' ? 0 : 1);
      expect(await fixture.countMeteredReads()).toBe(fixture.reads.length);
    });

    it.each([
      'import',
      'confirm',
    ] as const)('OAuth recovers committed %s without rewriting or sending twice', async (loss) => {
      const { oauthOrderFixture } = await import(
        './web-order-recovery-nomination.pg.oauth.test-helpers'
      );
      const fixture = await oauthOrderFixture();
      const selected = await fixture.openOAuth();
      const legacy = await fixture.legacyStamp();
      expect(await fixture.run(selected, { loss })).toBe(false);
      const [before] = await fixture.fingerprints();
      expect(before).toMatchObject({
        orderId: fixture.orders[0]?.id,
        delivered: loss === 'confirm',
      });
      const retained = await fixture.readRetained();
      if (!retained) throw Error('Missing retained committed effect selection');
      expect(retained).toEqual(selected);
      expect(await fixture.run(retained, { mode: 'retained' })).toBe(true);
      const after = (await fixture.fingerprints()).find(
        ({ orderId }) => orderId === before?.orderId
      );
      expect(after).toMatchObject({
        canonicalId: before?.canonicalId,
        cacheId: before?.cacheId,
        effectStamp: before?.effectStamp,
        delivered: true,
      });
      if (loss === 'confirm') expect(after).toEqual(before);
      expect(fixture.sends).toEqual(fixture.orders.map(({ id }) => id));
      expect(await fixture.stored()).toMatchObject({
        completed: checkpoint,
        imports: 2,
        caches: 2,
        oauthAttempts: 2,
        oauthDelivered: 2,
      });
      expect(await fixture.legacyStamp()).toBe(legacy);
    });

    it('OAuth import recovery still requires an unchanged fresh item sample', async () => {
      const { oauthOrderFixture } = await import(
        './web-order-recovery-nomination.pg.oauth.test-helpers'
      );
      const fixture = await oauthOrderFixture();
      expect(
        await fixture.run(await fixture.openOAuth(), { loss: 'import' })
      ).toBe(false);
      const before = await fixture.fingerprints();
      const retained = await fixture.readRetained();
      if (!retained) throw Error('Missing retained changed-sample selection');
      expect(
        await fixture.run(retained, { mode: 'retained', alter: 'item' })
      ).toBe(false);
      expect(await fixture.fingerprints()).toEqual(before);
      expect(await fixture.stored()).toMatchObject({
        completed: null,
        imports: 1,
        oauthAttempts: 0,
      });
      expect(fixture.sends).toHaveLength(0);
    });

    it('OAuth lost finish reports only its exact immutable terminal result', async () => {
      const { oauthOrderFixture } = await import(
        './web-order-recovery-nomination.pg.oauth.test-helpers'
      );
      const fixture = await oauthOrderFixture();
      const selected = await fixture.openOAuth();
      const legacy = await fixture.legacyStamp();
      expect(await fixture.run(selected, { loss: 'finish' })).toBe(false);
      const terminal = await fixture.terminalStamp();
      const effects = await fixture.fingerprints();
      expect(terminal).toBeTruthy();
      expect(await fixture.readRetained()).toBeNull();
      expect(await fixture.finish(selected)).toEqual({
        status: 'committed',
        value: true,
      });
      expect(await fixture.finish(selected, '2004-01-01T12:40:01Z')).toEqual({
        status: 'committed',
        value: false,
      });
      expect(await fixture.terminalStamp()).toBe(terminal);
      expect(await fixture.fingerprints()).toEqual(effects);
      expect(await fixture.legacyStamp()).toBe(legacy);
      expect(fixture.sends).toHaveLength(2);
    });

    it.each([
      'country',
      'shop',
      'order',
    ] as const)('OAuth wrong item %s holds without effects', async (alter) => {
      const { oauthOrderFixture } = await import(
        './web-order-recovery-nomination.pg.oauth.test-helpers'
      );
      const fixture = await oauthOrderFixture();
      expect(await fixture.run(await fixture.openOAuth(), { alter })).toBe(
        false
      );
      expect(await fixture.stored()).toMatchObject({
        completed: null,
        imports: 0,
        caches: 0,
        items: 0,
        oauthAttempts: 0,
      });
      expect(fixture.sends).toHaveLength(0);
      expect(await fixture.countMeteredReads()).toBe(2);
    });
  }
);
