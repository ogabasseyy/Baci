import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSparkleLayers } from './build-sparkle-layers.mjs';

test('buildSparkleLayers assigns sequential IDs with drifting positions and twinkling opacity', () => {
  let id = 10;
  const sparkles = buildSparkleLayers(() => ++id);

  assert.ok(sparkles.length >= 10);
  assert.equal(sparkles[0].ind, 11);
  assert.equal(sparkles.at(-1).ind, 10 + sparkles.length);
  for (const sparkle of sparkles) {
    assert.notDeepEqual(sparkle.ks.p.k[0].s, sparkle.ks.p.k.at(-1).s);
    assert.equal(sparkle.ks.o.k[0].s[0], 0);
    assert.ok(sparkle.ks.o.k.at(-1).s[0] > 0);
  }
});
