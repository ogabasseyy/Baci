import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createOpaqueVault } from './opaque-vault.ts';
import { createSessionVault } from './session-vault.ts';
import { createAuthStorage } from './storage.ts';
import { databaseFixture } from './test-fixtures.ts';

const actor = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const connection = '20000000-0000-4000-8000-000000000001';
const merchant = '30000000-0000-4000-8000-000000000001';
test('pilot edit discovery selects only an existing-store connection for the configured owner and merchant', {
  timeout: 90000,
}, async () => {
  const fixture = await databaseFixture();
  try {
    await fixture.pool.query('INSERT INTO auth.users VALUES($1),($2)', [
      actor,
      other,
    ]);
    const keys = new Map([['k1', randomBytes(32)]]);
    const pilot = createAuthStorage(
      fixture.providerPool,
      createSessionVault({ activeKeyId: 'k1', keys }),
      createOpaqueVault('k1', keys),
      { actorUserId: actor, merchantId: merchant }
    );
    const base = {
      actorUserId: actor,
      grantVersion: 1,
      scopes: ['storefront.read', 'storefront.write'] as const,
      allowedMerchantIds: [merchant],
      allowCreateStore: false,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    const cases = [
      { actorUserId: other },
      { allowedMerchantIds: [] },
      { allowCreateStore: true },
      {
        scopes: [
          'storefront.read',
          'storefront.write',
          'storefront.publish',
        ] as const,
      },
      {},
    ];
    for (const [index, patch] of cases.entries()) {
      await pilot.createConnection(
        {
          ...base,
          ...patch,
          scopes: [...(patch.scopes ?? base.scopes)],
          connectionId: `20000000-0000-4000-8000-00000000000${index + 1}`,
          providerGrantId: `grant-${index}`,
        },
        {
          accessToken: 'synthetic-access',
          refreshToken: 'synthetic-refresh',
          expiresAt: 1,
        }
      );
    }
    const stamped = await fixture.pool.query(
      'SELECT count(*)::int AS count FROM builder_authorization.connections WHERE pilot_qualification'
    );
    assert.equal(stamped.rows[0]?.count, 1);
    const expected = '20000000-0000-4000-8000-000000000005';
    assert.deepEqual(await pilot.listActiveEditConnections(null, 1), [
      expected,
    ]);
    assert.deepEqual(await pilot.listActiveEditConnections(expected, 1), []);
    assert.deepEqual(
      await pilot.listActiveEditConnections(null, 10, null, true),
      [expected]
    );
    const allocation = '20000000-0000-4000-8000-000000000009';
    await fixture.providerPool.query(
      `INSERT INTO builder_authorization.connections
    (id,actor_user_id,provider_grant_id,scopes,allow_create_store,allowed_merchant_ids,expires_at,status,revoked_at)
    VALUES($1,$2,$3,ARRAY['storefront.read','storefront.write'],true,ARRAY[$4::uuid],now(),'revoked',now())`,
      [allocation, other, `pilot-private-store:${allocation}`, merchant]
    );
    assert.deepEqual(
      await pilot.listActiveEditConnections(null, 10, null, false),
      [expected]
    );
    assert.deepEqual(
      await pilot.listActiveEditConnections(null, 10, null, true),
      [connection, expected]
    );
  } finally {
    await fixture.close();
  }
});
