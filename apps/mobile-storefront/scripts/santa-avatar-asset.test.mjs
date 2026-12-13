import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the Santa avatar has the expected PNG header, dimensions and trailer', () => {
  const asset = readFileSync(
    new URL('../assets/images/santa-head.png', import.meta.url)
  );
  assert.equal(asset.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(asset.subarray(8, 16).toString('hex'), '0000000d49484452');
  assert.equal(asset.readUInt32BE(16), 128);
  assert.equal(asset.readUInt32BE(20), 128);
  assert.equal(asset[25], 6, 'Santa needs RGBA transparency');
  assert.equal(asset.subarray(-12).toString('hex'), '0000000049454e44ae426082');
});
