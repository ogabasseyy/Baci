import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMascotLayers } from './build-mascot-layers.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

test('buildMascotLayers parents limbs and torso to phone-motion with floor-relative bounce and no -0 angles', () => {
  let id = 0;
  const layers = buildMascotLayers(() => ++id);
  const find = (name) => layers.find((layer) => layer.nm === name);

  const walker = find('phone-motion');
  const shadow = find('mascot-shadow');
  assert.ok(walker && shadow);
  assert.equal(walker.ty, 3);

  for (const child of ['torso', 'leg-front', 'leg-back', 'arm-front', 'arm-back']) {
    assert.equal(find(child)?.parent, walker.ind, `${child} is parented to walker`);
  }

  assert.ok(walker.ks.p.k[0].s[0] < 0);
  assert.ok(walker.ks.p.k.at(-1).s[0] > SPLASH_SCENE.WIDTH);

  const separations = walker.ks.p.k.map(
    (frame, idx) => shadow.ks.p.k[idx].s[1] - frame.s[1]
  );
  assert.ok(Math.max(...separations) - Math.min(...separations) >= 8);

  const legBackAngles = find('leg-back').ks.r.k.map((frame) => frame.s[0]);
  assert.ok(
    legBackAngles.every((angle) => !Object.is(angle, -0)),
    'leg-back keyframes never emit negative zero'
  );
});
