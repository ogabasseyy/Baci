import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShapeLayer } from './create-shape-layer.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

test('createShapeLayer applies transform defaults, appends group tr, and preserves extra overrides', () => {
  const layer = createShapeLayer(
    7,
    'test-shape',
    { p: { a: 0, k: [12, 34, 0] }, o: { a: 0, k: 80 } },
    [{ ty: 'gr', nm: 'G', it: [{ ty: 'el', d: 1 }] }],
    { parent: 3, td: 1 }
  );

  assert.equal(layer.ind, 7);
  assert.equal(layer.ty, 4);
  assert.equal(layer.nm, 'test-shape');
  assert.equal(layer.op, SPLASH_SCENE.DURATION);
  assert.equal(layer.parent, 3);
  assert.equal(layer.td, 1);
  assert.deepEqual(layer.ks.p, { a: 0, k: [12, 34, 0] });
  assert.deepEqual(layer.ks.o, { a: 0, k: 80 });
  assert.deepEqual(layer.ks.s, { a: 0, k: [100, 100, 100] });
  assert.equal(layer.shapes[0].it.at(-1).ty, 'tr');
});
