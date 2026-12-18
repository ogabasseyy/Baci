import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createSplashAnimation } from './native-splash-animation.mjs';

test('native splash builds a lightweight vector flagship reveal with seasonal festive-cap and bouncy mascot', () => {
  const animation = createSplashAnimation();
  assert.deepEqual(
    [animation.w, animation.h, animation.fr, animation.op],
    [450, 876, 30, 105]
  );

  // Only crisp brand PNGs (mark, wordmark, tagline) — background & mascot are pure vectors
  assert.deepEqual(
    animation.assets.map((asset) => asset.id),
    ['mark', 'wordmark', 'tagline']
  );
  assert.ok(
    animation.assets.every((asset) =>
      asset.p.startsWith('data:image/png;base64,')
    )
  );
  assert.ok(
    JSON.stringify(animation).length < 120_000,
    'the launch animation stays under 120 KB for fast cold-start decode'
  );

  const find = (name) => animation.layers.find((layer) => layer.nm === name);
  for (const name of [
    'festive-cap',
    'logo-mark',
    'wordmark-matte',
    'logo-wordmark',
    'mark-ring-trace',
    'accent-hairline',
    'tagline',
    'phone-motion',
    'torso',
    'leg-front',
    'leg-back',
    'arm-front',
    'arm-back',
    'mascot-shadow',
    'horizon-glow',
    'ambient-glow',
    'background',
  ]) {
    assert.ok(find(name), `${name} missing`);
  }

  // Official 1:1 brand ratio: mark and wordmark settle at the exact same scale
  const mark = find('logo-mark');
  const wordmark = find('logo-wordmark');
  assert.equal(mark.ks.s.k.at(-1).s[0], wordmark.ks.s.k[0]);
  assert.equal(mark.ks.o.k.at(-1).s[0], 100);
  assert.equal(wordmark.ks.o.k.at(-1).s[0], 100);
  assert.equal(find('tagline').ks.o.k.at(-1).s[0], 94);
  assert.equal(find('festive-cap').ks.o.k.at(-1).s[0], 100);

  // Wordmark keeps comfortable horizontal margin inside tall-phone cover crop
  const wordmarkAsset = animation.assets.find(
    (entry) => entry.id === wordmark.refId
  );
  const wordmarkWidth = (wordmarkAsset.w * wordmark.ks.s.k[0]) / 100;
  assert.ok(
    wordmark.ks.p.k.at(-1).s[0] + wordmarkWidth / 2 <= 380,
    'wordmark keeps comfortable horizontal margin inside tall-phone cover crop'
  );

  // Mascot moves cleanly left-to-right with step bounce and exits right
  const walker = find('phone-motion');
  assert.equal(find('torso').parent, walker.ind);
  assert.equal(find('leg-front').parent, walker.ind);
  assert.equal(find('leg-back').parent, walker.ind);
  assert.ok(walker.ks.p.k[0].s[0] < 0, 'mascot enters from the left');
  assert.ok(
    walker.ks.p.k.at(-1).s[0] > animation.w,
    'mascot exits completely to the right'
  );
  const shadow = find('mascot-shadow');
  const hipSeparations = walker.ks.p.k.map(
    (frame, idx) => shadow.ks.p.k[idx].s[1] - frame.s[1]
  );
  assert.ok(
    Math.max(...hipSeparations) - Math.min(...hipSeparations) >= 8,
    'mascot has vertical step bounce relative to the curved horizon floor'
  );

  assert.deepEqual(
    JSON.parse(
      readFileSync(
        new URL('../assets/splash-scene/native-splash.json', import.meta.url)
      )
    ),
    animation
  );
});
