import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildFestiveCapLayer,
  buildSparkleLayers,
} from './festive-layers.mjs';

test('buildFestiveCapLayer emits a self-contained festive-cap layer anchored above markFinalX', () => {
  let id = 0;
  const cap = buildFestiveCapLayer(() => ++id, 95);

  assert.equal(cap.nm, 'festive-cap');
  assert.equal(cap.ind, 1);
  assert.equal(cap.ks.o.k[0].s[0], 0);
  assert.equal(cap.ks.o.k.at(-1).s[0], 100);
  assert.equal(cap.ks.p.k.at(-1).s[0], 93);
  assert.ok(
    cap.ks.p.k[0].s[1] < cap.ks.p.k.at(-1).s[1],
    'cap drops downward onto the O mark'
  );
  assert.deepEqual(
    cap.shapes.map((group) => group.nm),
    ['PomPom', 'Brim', 'HatBody']
  );
});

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
