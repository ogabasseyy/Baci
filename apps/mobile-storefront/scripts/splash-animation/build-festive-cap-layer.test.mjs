import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFestiveCapLayer } from './build-festive-cap-layer.mjs';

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
