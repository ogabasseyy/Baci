import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { animateKeyframes } from './splash-animation/animate-keyframes.mjs';
import { buildBackdropLayers } from './splash-animation/build-backdrop-layers.mjs';
import { buildFestiveCapLayer } from './splash-animation/build-festive-cap-layer.mjs';
import { buildMascotLayers } from './splash-animation/build-mascot-layers.mjs';
import { buildSparkleLayers } from './splash-animation/build-sparkle-layers.mjs';
import { createShapeLayer } from './splash-animation/create-shape-layer.mjs';
import { SPLASH_SCENE } from './splash-animation/splash-constants.mjs';

const still = (k) => ({ a: 0, k });
const { CY, DURATION, FPS, HEIGHT, SPRING_OUT, WIDTH } = SPLASH_SCENE;

export function createSplashAnimation() {
  const readPng = (name) => {
    const data = readFileSync(
      new URL(`../assets/splash-scene/${name}.png`, import.meta.url)
    );
    return {
      id: name,
      w: data.readUInt32BE(16),
      h: data.readUInt32BE(20),
      u: '',
      p: `data:image/png;base64,${data.toString('base64')}`,
      e: 1,
    };
  };

  const assets = [readPng('mark'), readPng('wordmark'), readPng('tagline')];
  const [markAsset, wordmarkAsset, taglineAsset] = assets;

  // Lock mark.png (174x212) and wordmark.png (1026x212) to one shared scale
  // so the O-mark and "gabassey®" preserve the exact 1:1 official brand ratio.
  const logoScale = 23.6;
  const markFinalX = 95;
  const wordFinalX = 240;
  const tagScale = (206 / taglineAsset.w) * 100;

  let id = 0;
  const nextInd = () => ++id;

  const layers = [
    buildFestiveCapLayer(nextInd, markFinalX),

    {
      ddd: 0,
      ind: nextInd(),
      ty: 2,
      nm: 'logo-mark',
      refId: 'mark',
      sr: 1,
      ks: {
        o: animateKeyframes([[0, [0]], [4, [100]], [DURATION, [100]]]),
        r: animateKeyframes([[0, [-28]], [18, [0]], [DURATION, [0]]], SPRING_OUT),
        p: animateKeyframes([
          [0, [225, CY, 0]],
          [20, [225, CY, 0]],
          [42, [markFinalX, CY, 0]],
          [DURATION, [markFinalX, CY, 0]],
        ]),
        a: still([markAsset.w / 2, markAsset.h / 2, 0]),
        s: animateKeyframes(
          [
            [0, [logoScale * 0.55, logoScale * 0.55, 100]],
            [14, [logoScale * 1.14, logoScale * 1.14, 100]],
            [20, [logoScale * 1.06, logoScale * 1.06, 100]],
            [42, [logoScale, logoScale, 100]],
            [DURATION, [logoScale, logoScale, 100]],
          ],
          SPRING_OUT
        ),
      },
      ao: 0,
      ip: 0,
      op: DURATION,
      st: 0,
      bm: 0,
    },

    createShapeLayer(
      nextInd(),
      'wordmark-matte',
      {
        p: animateKeyframes([
          [0, [118, CY, 0]],
          [20, [118, CY, 0]],
          [42, [244, CY, 0]],
          [DURATION, [244, CY, 0]],
        ]),
        s: animateKeyframes([
          [0, [0, 100, 100]],
          [20, [0, 100, 100]],
          [42, [100, 100, 100]],
          [DURATION, [100, 100, 100]],
        ]),
      },
      [
        {
          ty: 'gr',
          nm: 'Matte',
          it: [
            { ty: 'rc', d: 1, s: still([260, 76]), p: still([0, 0]), r: still(0), nm: 'Rect' },
            { ty: 'fl', c: still([1, 1, 1, 1]), o: still(100), r: 1, nm: 'Fill' },
          ],
        },
      ],
      { td: 1 }
    ),

    {
      ddd: 0,
      ind: nextInd(),
      ty: 2,
      nm: 'logo-wordmark',
      refId: 'wordmark',
      sr: 1,
      tt: 1,
      ks: {
        o: animateKeyframes([[0, [0]], [22, [0]], [36, [100]], [DURATION, [100]]]),
        r: still(0),
        p: animateKeyframes([
          [0, [wordFinalX - 24, CY, 0]],
          [22, [wordFinalX - 24, CY, 0]],
          [44, [wordFinalX, CY, 0]],
          [DURATION, [wordFinalX, CY, 0]],
        ]),
        a: still([wordmarkAsset.w / 2, wordmarkAsset.h / 2, 0]),
        s: still([logoScale, logoScale, 100]),
      },
      ao: 0,
      ip: 0,
      op: DURATION,
      st: 0,
      bm: 0,
    },

    createShapeLayer(
      nextInd(),
      'mark-ring-trace',
      {
        o: animateKeyframes([[0, [0]], [3, [95]], [22, [70]], [34, [0]], [DURATION, [0]]]),
        r: animateKeyframes([[0, [-90]], [28, [45]], [DURATION, [45]]]),
        p: still([225, CY, 0]),
        s: animateKeyframes([
          [0, [70, 70, 100]],
          [18, [105, 105, 100]],
          [34, [165, 165, 100]],
          [DURATION, [165, 165, 100]],
        ]),
      },
      [
        {
          ty: 'gr',
          nm: 'Ring',
          it: [
            { ty: 'el', d: 1, s: still([76, 76]), p: still([0, 0]), nm: 'Ellipse' },
            { ty: 'st', c: still([0.92, 0.14, 0.18, 1]), o: still(100), w: still(2.2), lc: 2, lj: 2, nm: 'Stroke' },
            {
              ty: 'tm',
              s: animateKeyframes([[0, [0]], [16, [0]], [32, [100]], [DURATION, [100]]]),
              e: animateKeyframes([[0, [0]], [16, [100]], [DURATION, [100]]]),
              o: still(0),
              m: 1,
              nm: 'Trim',
            },
          ],
        },
      ]
    ),

    createShapeLayer(
      nextInd(),
      'accent-hairline',
      {
        o: animateKeyframes([[0, [0]], [34, [0]], [46, [85]], [DURATION, [85]]]),
        p: still([225, CY + 40, 0]),
        s: animateKeyframes([
          [0, [0, 100, 100]],
          [34, [0, 100, 100]],
          [54, [100, 100, 100]],
          [DURATION, [100, 100, 100]],
        ]),
      },
      [
        {
          ty: 'gr',
          nm: 'Line',
          it: [
            { ty: 'rc', d: 1, s: still([44, 2.2]), p: still([0, 0]), r: still(1.1), nm: 'Bar' },
            { ty: 'fl', c: still([0.88, 0.14, 0.19, 1]), o: still(100), r: 1, nm: 'Fill' },
          ],
        },
      ]
    ),

    {
      ddd: 0,
      ind: nextInd(),
      ty: 2,
      nm: 'tagline',
      refId: 'tagline',
      sr: 1,
      ks: {
        o: animateKeyframes([[0, [0]], [40, [0]], [58, [94]], [DURATION, [94]]]),
        r: still(0),
        p: animateKeyframes([
          [0, [225, CY + 74, 0]],
          [40, [225, CY + 74, 0]],
          [58, [225, CY + 62, 0]],
          [DURATION, [225, CY + 62, 0]],
        ]),
        a: still([taglineAsset.w / 2, taglineAsset.h / 2, 0]),
        s: still([tagScale, tagScale, 100]),
      },
      ao: 0,
      ip: 0,
      op: DURATION,
      st: 0,
      bm: 0,
    },

    ...buildMascotLayers(nextInd),
    ...buildSparkleLayers(nextInd),
    ...buildBackdropLayers(nextInd),
  ];

  return {
    v: '5.7.4',
    fr: FPS,
    ip: 0,
    op: DURATION,
    w: WIDTH,
    h: HEIGHT,
    nm: 'Ogabassey native splash',
    ddd: 0,
    assets,
    layers,
    markers: [{ tm: 0, cm: 'loop', dr: DURATION }],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(
    new URL('../assets/splash-scene/native-splash.json', import.meta.url),
    JSON.stringify(createSplashAnimation())
  );
}
