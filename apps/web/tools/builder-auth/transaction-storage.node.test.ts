import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOpaqueVault } from './opaque-vault.ts';
import { databaseFixture } from './test-fixtures.ts';
import { createTransactionStorage } from './transaction-storage.ts';

test('browser transactions preserve encrypted values and are consumed only by their matching browser', {
  timeout: 90_000,
}, async () => {
  const { close, providerPool } = await databaseFixture();
  try {
    const storage = createTransactionStorage(
      providerPool,
      createOpaqueVault('fixture', new Map([['fixture', Buffer.alloc(32, 7)]]))
    );
    const id = 'a'.repeat(64);
    const browser = 'b'.repeat(64);
    const value = { state: 'synthetic-state' };
    await storage.putTransaction(id, browser, value);
    const { rows } = await providerPool.query(
      'SELECT sealed FROM builder_authorization.transactions WHERE id_hash=$1',
      [id]
    );
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows[0].sealed), /synthetic-state/);
    assert.equal(await storage.takeTransaction(id, 'c'.repeat(64)), null);
    assert.deepEqual(await storage.takeTransaction(id, browser), value);
    assert.equal(await storage.takeTransaction(id, browser), null);
  } finally {
    await close();
  }
});
