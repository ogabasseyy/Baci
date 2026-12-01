import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  animate,
  DURATION,
  EASE_IN_OUT,
  shapeLayer,
  still,
  tr,
} from './lottie-helpers.mjs';

test('animate preserves easing dimensions for 1D and 3D properties and terminates cleanly', () => {
  const scalar = animate([
    [0, [0]],
    [10, [100]],
  ]);
  assert.equal(scalar.a, 1);
  assert.equal(scalar.k.length, 2);
  assert.deepEqual(scalar.k[0].s, [0]);
  assert.deepEqual(scalar.k[0].e, [100]);
  assert.equal(scalar.k[0].i.x.length, 1);
  assert.equal(scalar.k[0].o.y.length, 1);
  assert.deepEqual(scalar.k[1], { t: 10, s: [100] });

  const vector = animate(
    [
      [0, [10, 20, 0]],
      [30, [50, 80, 0]],
    ],
    EASE_IN_OUT
  );
  assert.deepEqual(vector.k[0].i.x, [0.42, 0.42, 0.42]);
  assert.deepEqual(vector.k[0].o.x, [0.58, 0.58, 0.58]);
  assert.deepEqual(vector.k[1], { t: 30, s: [50, 80, 0] });
});

test('shapeLayer applies defaults and preserves ks and extra overrides', () => {
  const layer = shapeLayer(
    7,
    'test-shape',
    { p: still([12, 34, 0]), o: still(80) },
    [{ ty: 'gr', nm: 'G', it: [tr()] }],
    { parent: 3, td: 1 }
  );
  assert.equal(layer.ind, 7);
  assert.equal(layer.ty, 4);
  assert.equal(layer.nm, 'test-shape');
  assert.equal(layer.op, DURATION);
  assert.equal(layer.parent, 3);
  assert.equal(layer.td, 1);
  assert.deepEqual(layer.ks.p, still([12, 34, 0]));
  assert.deepEqual(layer.ks.o, still(80));
  assert.deepEqual(layer.ks.s, still([100, 100, 100]));
  assert.deepEqual(layer.ks.r, still(0));
});
