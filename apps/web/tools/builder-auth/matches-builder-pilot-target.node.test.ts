import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesBuilderPilotTarget } from './matches-builder-pilot-target.ts';

const pilot = { actorUserId: 'synthetic-owner', merchantId: 'synthetic-store' };
const connection = {
  actorUserId: pilot.actorUserId,
  allowedMerchantIds: [pilot.merchantId],
  allowCreateStore: false,
  scopes: ['storefront.read'],
};

test('accepts read-only and read/write grants for the selected owner and store', () => {
  assert(matchesBuilderPilotTarget(connection, pilot));
  assert(
    matchesBuilderPilotTarget(
      { ...connection, scopes: ['storefront.read', 'storefront.write'] },
      pilot
    )
  );
});

test('rejects a different target or permissions beyond the pilot', () => {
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
