import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  builderPilotScopes,
  matchesBuilderPilotTarget,
} from './pilot-policy.ts';

const pilot = { actorUserId: 'synthetic-owner', merchantId: 'synthetic-store' };
const connection = {
  actorUserId: pilot.actorUserId,
  allowedMerchantIds: [pilot.merchantId],
  allowCreateStore: false,
  scopes: ['storefront.read'],
};

test('pilot accepts read-only and read/write grants for the selected owner and store', () => {
  assert.deepEqual(builderPilotScopes, ['storefront.read', 'storefront.write']);
  assert(matchesBuilderPilotTarget(connection, pilot));
  assert(
    matchesBuilderPilotTarget(
      { ...connection, scopes: ['storefront.read', 'storefront.write'] },
      pilot
    )
  );
});

test('pilot rejects connections with a different target or permissions beyond the pilot', () => {
  const denied = [
    { actorUserId: 'different-owner' },
    { allowedMerchantIds: [] },
    { allowedMerchantIds: ['different-store'] },
    { allowedMerchantIds: [pilot.merchantId, 'different-store'] },
    { allowCreateStore: true },
    { scopes: ['storefront.write'] },
    { scopes: ['storefront.read', 'storefront.publish'] },
    { scopes: ['storefront.read', 'admin'] },
  ];
  for (const patch of denied)
    assert.equal(
      matchesBuilderPilotTarget({ ...connection, ...patch }, pilot),
      false
    );
});
