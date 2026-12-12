import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPilotTargetMatcher } from './create-pilot-target-matcher.ts';

test('allows only the configured owner/store or independently enrolled pair', async () => {
  let reads = 0;
  const matches = createPilotTargetMatcher({
    ownerId: 'owner',
    merchantId: 'store',
    async readEnrolledTarget() {
      reads++;
      return { actorUserId: 'enrolled', merchantId: 'new-store' };
    },
  });
  assert.equal(await matches('owner', 'store'), true);
  assert.equal(await matches('owner', 'new-store'), false);
  assert.equal(reads, 0);
  assert.equal(await matches('enrolled', 'new-store'), true);
  assert.equal(await matches('enrolled', 'store'), false);
  assert.equal(await matches('stranger', 'new-store'), false);
});
