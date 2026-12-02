import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBackdropLayers } from './build-backdrop-layers.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

test('buildBackdropLayers creates horizon glow, ambient aura, and full-bleed background', () => {
  let id = 20;
  const layers = buildBackdropLayers(() => ++id);

  assert.deepEqual(
    layers.map((layer) => layer.nm),
    ['horizon-glow', 'ambient-glow', 'background']
  );

  const background = layers[2];
  const rect = background.shapes[0].it.find((item) => item.ty === 'rc');
  assert.deepEqual(rect.s.k, [SPLASH_SCENE.WIDTH, SPLASH_SCENE.HEIGHT]);

  const fill = background.shapes[0].it.find((item) => item.ty === 'fl');
  assert.deepEqual(fill.c.k, [0.1255, 0, 0.0431, 1]);
});
