import assert from 'node:assert/strict';
import { test } from 'node:test';
import { animateKeyframes } from './animate-keyframes.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

test('animateKeyframes matches easing dimensions for 1D and 3D values and emits a clean terminal keyframe', () => {
  const scalar = animateKeyframes([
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

  const vector = animateKeyframes(
    [
      [0, [10, 20, 0]],
      [30, [50, 80, 0]],
    ],
    SPLASH_SCENE.EASE_IN_OUT
  );
  assert.deepEqual(vector.k[0].i.x, [0.42, 0.42, 0.42]);
  assert.deepEqual(vector.k[0].o.x, [0.58, 0.58, 0.58]);
  assert.deepEqual(vector.k[1], { t: 30, s: [50, 80, 0] });
});
