import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPilotAuthPool } from './pilot-pool.ts';

test('pilot pool keeps explicit connection settings and handles idle client errors', async () => {
  const config = { host: 'synthetic.invalid', max: 2, query_timeout: 3000 };
  const pool = createPilotAuthPool(config);
  try {
    assert.equal(pool.options.host, config.host);
    assert.equal(pool.options.max, config.max);
    assert.equal(pool.options.query_timeout, config.query_timeout);
    assert.equal(pool.totalCount, 0);
    assert.doesNotThrow(() =>
      pool.emit('error', new Error('synthetic idle client disconnect'))
    );
  } finally {
    await pool.end();
  }
});
