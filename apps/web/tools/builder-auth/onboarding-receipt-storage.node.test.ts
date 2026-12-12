import assert from 'node:assert/strict';
import { test } from 'node:test';
import { databaseFixture } from './test-fixtures.ts';

const marker = 'a'.repeat(64);
const approval = 'b'.repeat(64);

test('receipt and replay marker commit atomically and allow recovery after a failed write', {
  timeout: 90_000,
}, async () => {
  const { storage, close } = await databaseFixture();
  try {
    await storage.putTransaction(approval, approval, 'conflicting value');
    await assert.rejects(
      storage.putOnboardingReceipt(marker, approval, 'approved'),
      /duplicate key/i
    );
    assert.equal(await storage.takeTransaction(marker, marker), null);
    assert.equal(
      await storage.takeTransaction(approval, approval),
      'conflicting value'
    );

    await storage.putOnboardingReceipt(marker, approval, 'approved');
    assert.equal(await storage.takeTransaction(approval, approval), 'approved');
    await assert.rejects(
      storage.putOnboardingReceipt(marker, approval, 'replay'),
      /duplicate key/i
    );
    assert.equal(await storage.takeTransaction(approval, approval), null);
  } finally {
    await close();
  }
});
