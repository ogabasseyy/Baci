import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the Santa avatar has the PNG signature Android expects', () => {
  const asset = readFileSync(
    new URL('../assets/images/santa-head.png', import.meta.url)
  );
  assert.equal(asset.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});
