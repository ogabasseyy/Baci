import { expect } from 'vitest';
import { createJumiaWebOrderNativeIssuance } from './web-order-native-issuance';
import { createJumiaWebNativeOAuthOrderEffects } from './web-order-native-oauth-effects';
import { runJumiaWebNativeOAuthOrderPass } from './web-order-native-oauth-pass';
import type { JumiaNativeOAuthOrderSelection } from './web-order-native-oauth-selection';
import {
  createOrderFixtureSession,
  type Loss,
} from './web-order-recovery-nomination.pg.db.test-helpers';
import { orderFixture } from './web-order-recovery-nomination.pg.test-helpers';

export async function oauthOrderFixture() {
  const fixture = await orderFixture('oauth');
  const { db, seed, signal } = fixture;
  const readRetained = async () => {
    const { acquireSession } = createOrderFixtureSession();
    const {
      environment,
      merchantId,
      integrationId,
      shopId,
      familyId,
      grantRevision,
    } = seed.scope;
    if (!familyId) throw Error('Missing fixture family');
    const found = await createJumiaWebNativeOAuthOrderEffects(
      acquireSession
    ).readRetainedSelection(
      {
        environment,
        merchantId,
        integrationId,
        shopId,
        familyId,
        grantRevision,
        connectionType: 'oauth',
      },
      signal
    );
    // A confirmed negative lookup and a lost adapter acknowledgement differ.
    if (!found) throw Error('Retained fixture read was unconfirmed');
    return found.value;
  };
  async function run(
    selection: JumiaNativeOAuthOrderSelection,
    options: Readonly<{
      mode?: 'first' | 'retained';
      loss?: Loss;
      alter?: Parameters<typeof fixture.wire>[0];
      unknownSend?: boolean;
    }> = {}
  ) {
    if (fixture.reads.length) await fixture.waitForReadBudget();
    const connection = createOrderFixtureSession(options.loss);
    const reader = createJumiaWebNativeOAuthOrderEffects(
      connection.acquireSession
    );
    const nomination = {
      status: 'committed' as const,
      mode: options.mode ?? 'first',
      selection,
    };
    const transport = fixture.wire(options.alter);
    const reserve = fixture.reserveVendorSlot;
    const sender = fixture.notifier(options.unknownSend);
    const result = await runJumiaWebNativeOAuthOrderPass(
      { nomination, signal },
      {
        acquireSession: connection.acquireSession,
        isCurrentNomination(current, signal) {
          return (
            !signal.aborted &&
            JSON.stringify(current) === JSON.stringify(nomination)
          );
        },
        loadCredential: fixture.loadCredential,
        reserveVendorSlot(options) {
          expect(connection.active).toBe(0);
          return reserve(options);
        },
        sendVendorRead(url, init) {
          expect(connection.active).toBe(0);
          return transport(url, init);
        },
        sendNotification(scope, signal) {
          expect(connection.active).toBe(0);
          return sender(scope, signal);
        },
        readBackNativeOAuthOrderManifest(window, signal) {
          return reader.readBackVerifiedManifest(window, signal);
        },
      }
    );
    expect(connection.active).toBe(0);
    expect(connection.lost).toEqual(options.loss ? [options.loss] : []);
    return result;
  }

  const fingerprints = async () => {
    const { rows } = await db.query<{
      orderId: string;
      country: string;
      shopId: string;
      familyId: string;
      canonicalId: string;
      cacheId: string;
      attemptId: string | null;
      delivered: boolean;
      stamp: string;
      effectStamp: string;
    }>(
      `SELECT e.order_id AS "orderId",e.country_code AS country,e.shop_id AS "shopId",e.family_id AS "familyId",o.id AS "canonicalId",
          j.id AS "cacheId",a.attempt_id AS "attemptId",d.attempt_id IS NOT NULL AS delivered,
          ROW(e.xmin,e.ctid,o.xmin,o.ctid,j.xmin,j.ctid,
            (SELECT jsonb_agg(ROW(i.xmin,i.ctid,to_jsonb(i))::text ORDER BY i.id)
              FROM public.order_items i WHERE i.order_id=o.id))::text AS "effectStamp",
          ROW(a.xmin,a.ctid,d.xmin,d.ctid)::text AS stamp
        FROM jumia_order_private.native_oauth_order_effect e JOIN public.orders o ON o.id=e.canonical_id
        JOIN public.jumia_orders j ON j.id=e.cache_id
        LEFT JOIN jumia_order_private.native_oauth_notification_attempt a ON a.canonical_id=e.canonical_id
        LEFT JOIN jumia_order_private.native_oauth_notification_delivery d ON d.attempt_id=a.attempt_id
        WHERE e.integration_id=$1 ORDER BY e.order_id`,
      [seed.scope.integrationId]
    );
    return rows;
  };
  const terminalStamp = async () => {
    const { rows } = await db.query<{ value: string }>(
      `SELECT ROW(c.xmin,c.ctid,l.xmin,l.ctid,w.xmin,w.ctid,t.xmin,t.ctid,to_jsonb(t))::text AS value
        FROM jumia_order_private.native_checkpoint c JOIN jumia_order_private.lease l ON l.id=c.completed_lease_id
        JOIN jumia_order_private.work_window w ON w.id=l.work_window_id
        JOIN jumia_order_private.native_oauth_order_terminal t ON t.lease_id=l.id AND t.window_id=w.id
        WHERE c.integration_id=$1`,
      [seed.scope.integrationId]
    );
    return rows[0]?.value;
  };
  return {
    ...fixture,
    run,
    readRetained,
    fingerprints,
    terminalStamp,
    finish(
      selection: JumiaNativeOAuthOrderSelection,
      updatedBefore = selection.checkpoint
    ) {
      const { acquireSession } = createOrderFixtureSession();
      return createJumiaWebNativeOAuthOrderEffects(acquireSession).finish(
        { leaseId: selection.leaseId, updatedBefore },
        signal
      );
    },
    async discardAdmission() {
      const connection = createOrderFixtureSession('admission');
      const issuance = createJumiaWebOrderNativeIssuance(
        connection.acquireSession
      );
      await expect(
        issuance.openOAuth(fixture.request, signal)
      ).rejects.toThrow();
      expect(connection.lost).toEqual(['admission']);
      expect(connection.active).toBe(0);
    },
  };
}
