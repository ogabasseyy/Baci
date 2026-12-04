import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesPilotConnection } from './matches-pilot-connection.ts';

const pilot = { actorUserId: 'owner', merchantId: 'store' };
const row = {
  actorUserId: 'enrolled',
  allowedMerchantIds: ['new-store'],
  allowCreateStore: false,
  scopes: ['storefront.read', 'storefront.write'],
};

test('requires a fresh enrolled target for a different owner', async () => {
  assert.equal(await matchesPilotConnection(row, pilot), false);
  assert.equal(
    await matchesPilotConnection(row, pilot, async () => ({
      actorUserId: 'enrolled',
      merchantId: 'new-store',
    })),
    true
  );
  assert.equal(
    await matchesPilotConnection(row, pilot, async () => ({
      actorUserId: 'enrolled',
      merchantId: 'other-store',
    })),
    false
  );
  assert.equal(
    await matchesPilotConnection(
      { ...row, scopes: ['storefront.publish'] },
      pilot,
      async () => ({
        actorUserId: 'enrolled',
        merchantId: 'new-store',
      })
    ),
    false
  );
});
