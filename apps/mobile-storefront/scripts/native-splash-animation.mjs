import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WIDTH = 450;
const HEIGHT = 876;
const FPS = 30;
const DURATION = 105; // 3.5s @ 30fps
const CY = 418;

const EASE_OUT_EXPO = { i: { x: [0.16], y: [1] }, o: { x: [0.3], y: [0] } };
const EASE_IN_OUT = { i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } };
const SPRING_OUT = { i: { x: [0.18], y: [1] }, o: { x: [0.22], y: [0] } };

const still = (k) => ({ a: 0, k });
const tr = () => ({
  ty: 'tr',
  p: still([0, 0]),
  a: still([0, 0]),
  s: still([100, 100]),
  r: still(0),
  o: still(100),
});

function animate(points, ease = EASE_OUT_EXPO) {
  return {
    a: 1,
    k: points.map(([t, s], index) => {
      if (index === points.length - 1) return { t, s };
      const dim = s.length;
      return {
        t,
        s,
        e: points[index + 1][1],
        i: {
          x: Array(dim).fill(ease.i.x[0]),
          y: Array(dim).fill(ease.i.y[0]),
        },
        o: {
          x: Array(dim).fill(ease.o.x[0]),
          y: Array(dim).fill(ease.o.y[0]),
        },
      };
    }),
  };
}

function shapeLayer(ind, name, ks, shapes, extra = {}) {
  return {
    ddd: 0,
    ind,
    ty: 4,
    nm: name,
    sr: 1,
    ks: {
      o: ks.o ?? still(100),
      r: ks.r ?? still(0),
      p: ks.p ?? still([0, 0, 0]),
      a: ks.a ?? still([0, 0, 0]),
      s: ks.s ?? still([100, 100, 100]),
    },
    shapes,
    ao: 0,
    ip: 0,
    op: DURATION,
    st: 0,
    bm: 0,
    ...extra,
  };
}

function buildSparkleLayers(nextInd) {
  const specs = [
    [64, 130, 2.2, 6, 24, 0.2, true],
    [145, 195, 1.6, -5, 18, 1.4, false],
    [295, 145, 2.4, 8, 22, 2.7, true],
    [385, 215, 1.7, -6, 20, 0.9, false],
    [105, 300, 1.5, 5, 16, 3.8, false],
    [350, 315, 2.0, -4, 19, 4.5, true],
    [215, 165, 1.4, 4, 15, 5.1, false],
    [78, 530, 1.9, 7, 20, 2.1, true],
    [365, 545, 1.7, -7, 18, 3.3, false],
    [175, 610, 2.2, 5, 16, 1.1, true],
    [285, 590, 1.5, -4, 17, 4.9, false],
  ];

  return specs.map(([x, y, r, vx, vy, phase, warm], idx) => {
    const color = warm ? [1, 0.92, 0.86, 1] : [1, 0.86, 0.9, 1];
    const peak = Math.round((55 + (idx % 3) * 12) * (warm ? 1 : 0.9));
    const mid = Math.round(peak * 0.45);
    const tMid = Math.round(35 + ((phase * 11) % 35));
    return shapeLayer(
      nextInd(),
      `sparkle-${idx + 1}`,
      {
        o: animate(
          [
            [0, [0]],
            [14, [mid]],
            [tMid, [peak]],
            [Math.min(DURATION - 10, tMid + 28), [mid]],
            [DURATION, [peak]],
          ],
          EASE_IN_OUT
        ),
        p: animate(
          [
            [0, [x, y, 0]],
            [DURATION, [x + vx, y + vy, 0]],
          ],
          EASE_IN_OUT
        ),
      },
      [
        {
          ty: 'gr',
          nm: 'Dot',
          it: [
            { ty: 'el', d: 1, s: still([r * 2, r * 2]), p: still([0, 0]), nm: 'Core' },
            { ty: 'fl', c: still(color), o: still(100), r: 1, nm: 'Fill' },
            tr(),
          ],
        },
      ]
    );
  });
}

function buildFestiveCapLayer(nextInd, markFinalX) {
  // Single self-contained "festive-cap" layer so native iOS/Android strip it
  // automatically outside December (Jan–Nov) and show it Dec 1–31.
  return shapeLayer(
    nextInd(),
    'festive-cap',
    {
      o: animate([
        [0, [0]],
        [36, [0]],
        [41, [100]],
        [DURATION, [100]],
      ]),
      p: animate([
        [0, [markFinalX - 2, CY - 78, 0]],
        [36, [markFinalX - 2, CY - 78, 0]],
        [48, [markFinalX - 2, CY - 19, 0]],
        [53, [markFinalX - 2, CY - 22, 0]],
        [58, [markFinalX - 2, CY - 19.5, 0]],
        [DURATION, [markFinalX - 2, CY - 19.5, 0]],
      ]),
      r: animate([
        [0, [-30]],
        [36, [-30]],
        [48, [-10]],
        [54, [-18]],
        [60, [-14]],
        [DURATION, [-14]],
      ]),
      s: animate(
        [
          [0, [92, 108, 100]],
          [36, [92, 108, 100]],
          [46, [95, 106, 100]],
          [49, [112, 86, 100]],
          [55, [98, 103, 100]],
          [60, [100, 100, 100]],
          [DURATION, [100, 100, 100]],
        ],
        EASE_IN_OUT
      ),
    },
    [
      {
        ty: 'gr',
        nm: 'PomPom',
        it: [
          { ty: 'el', d: 1, s: still([8.8, 8.8]), p: still([17.5, -3.5]), nm: 'Ball' },
          { ty: 'fl', c: still([1, 1, 1, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'Brim',
        it: [
          { ty: 'rc', d: 1, s: still([33, 7.5]), p: still([0, 0]), r: still(3.8), nm: 'Pill' },
          { ty: 'fl', c: still([1, 1, 1, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'HatBody',
        it: [
          {
            ty: 'sh',
            d: 1,
            ks: still({
              c: true,
              v: [
                [-14, 0],
                [8, -19],
                [17, -4],
                [6, -7],
                [14, 0],
              ],
              i: [
                [0, 0],
                [-10, -4],
                [1, -4],
                [4, -3],
                [-1, -1],
              ],
              o: [
                [1, -15],
                [7, 3],
                [-2, -5],
                [4, 3],
                [0, 0],
              ],
            }),
            nm: 'Cone',
          },
          { ty: 'fl', c: still([0.88, 0.13, 0.18, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
    ]
  );
}

function buildMascotLayers(nextInd) {
  const startFrame = 10;
  const endFrame = 103;
  const steps = 13; // ~6.5 brisk strides across screen
  const posFrames = [];
  const shadowPosFrames = [];
  const shadowScaleFrames = [];
  const legFrontFrames = [];
  const legBackFrames = [];
  const armFrontFrames = [];
  const armBackFrames = [];
  const tiltFrames = [];

  for (let i = 0; i <= steps * 2; i++) {
    const frac = i / (steps * 2);
    const t = Math.round((startFrame + frac * (endFrame - startFrame)) * 10) / 10;
    const x = Math.round((-55 + frac * 565) * 10) / 10;
    const normX = (x - 225) / 225;
    const floorY = 768 + normX * normX * 10;
    const isApex = i % 2 === 1;
    const bounce = isApex ? 10.5 : 0;
    const hipY = Math.round((floorY - 30 - bounce) * 10) / 10;
    posFrames.push([t, [x, hipY, 0]]);
    shadowPosFrames.push([t, [x, Math.round((floorY + 2) * 10) / 10, 0]]);
    const sScale = isApex ? 74 : 100;
    shadowScaleFrames.push([t, [sScale, sScale, 100]]);

    const phase = i % 4;
    const swing = phase === 1 ? 26 : phase === 3 ? -26 : 0;
    legFrontFrames.push([t, [swing]]);
    legBackFrames.push([t, [swing === 0 ? 0 : -swing]]);
    armFrontFrames.push([t, [-swing + 16]]);
    armBackFrames.push([t, [swing - 16]]);
    tiltFrames.push([t, [isApex ? 8.5 : 4.5]]);
  }

  const fade = animate([
    [0, [0]],
    [startFrame, [0]],
    [startFrame + 6, [100]],
    [endFrame - 7, [100]],
    [endFrame, [0]],
    [DURATION, [0]],
  ]);

  const walkerInd = nextInd();
  const walker = {
    ddd: 0,
    ind: walkerInd,
    ty: 3,
    nm: 'phone-motion',
    sr: 1,
    ks: {
      o: fade,
      r: still(0),
      p: animate(posFrames, EASE_IN_OUT),
      a: still([0, 0, 0]),
      s: still([100, 100, 100]),
    },
    ao: 0,
    ip: 0,
    op: DURATION,
    st: 0,
    bm: 0,
  };

  const makeLeg = (name, rotFrames, isBack) =>
    shapeLayer(
      nextInd(),
      name,
      {
        o: fade,
        r: animate(rotFrames, EASE_IN_OUT),
        p: still([0, 0, 0]),
      },
      [
        {
          ty: 'gr',
          nm: 'Sneaker',
          it: [
            { ty: 'rc', d: 1, s: still([20, 3.2]), p: still([4.5, 27]), r: still(1.6), nm: 'Sole' },
            { ty: 'fl', c: still(isBack ? [0.83, 0.78, 0.8, 1] : [1, 1, 1, 1]), o: still(100), r: 1, nm: 'SoleFill' },
            tr(),
          ],
        },
        {
          ty: 'gr',
          nm: 'ShoeTop',
          it: [
            { ty: 'rc', d: 1, s: still([19, 8.5]), p: still([4, 23]), r: still(4), nm: 'Upper' },
            { ty: 'fl', c: still(isBack ? [0.71, 0.09, 0.13, 1] : [0.9, 0.13, 0.18, 1]), o: still(100), r: 1, nm: 'UpperFill' },
            tr(),
          ],
        },
        {
          ty: 'gr',
          nm: 'Stem',
          it: [
            { ty: 'rc', d: 1, s: still([4.8, 22]), p: still([0, 11]), r: still(2.4), nm: 'Bar' },
            { ty: 'fl', c: still(isBack ? [0.48, 0.06, 0.1, 1] : [0.66, 0.09, 0.13, 1]), o: still(100), r: 1, nm: 'StemFill' },
            tr(),
          ],
        },
      ],
      { parent: walkerInd }
    );

  const makeArm = (name, x, rotFrames, isBack) =>
    shapeLayer(
      nextInd(),
      name,
      {
        o: fade,
        r: animate(rotFrames, EASE_IN_OUT),
        p: still([x, -32, 0]),
      },
      [
        {
          ty: 'gr',
          nm: 'Hand',
          it: [
            { ty: 'el', d: 1, s: still([9, 9]), p: still([isBack ? 10 : -10, 16]), nm: 'Glove' },
            { ty: 'fl', c: still(isBack ? [0.9, 0.85, 0.87, 1] : [1, 1, 1, 1]), o: still(100), r: 1, nm: 'GloveFill' },
            tr(),
          ],
        },
        {
          ty: 'gr',
          nm: 'Limb',
          it: [
            { ty: 'rc', d: 1, s: still([4.6, 17]), p: still([isBack ? 5 : -5, 8]), r: still(2.3), nm: 'Arm' },
            { ty: 'fl', c: still(isBack ? [0.55, 0.07, 0.11, 1] : [0.72, 0.09, 0.14, 1]), o: still(100), r: 1, nm: 'ArmFill' },
            tr(),
          ],
        },
      ],
      { parent: walkerInd }
    );

  const torso = shapeLayer(
    nextInd(),
    'torso',
    {
      o: fade,
      r: animate(tiltFrames, EASE_IN_OUT),
      p: still([0, -34, 0]),
    },
    [
      {
        ty: 'gr',
        nm: 'Smile',
        it: [
          {
            ty: 'sh',
            d: 1,
            ks: still({
              c: false,
              v: [
                [-4, 7],
                [2.5, 11.5],
                [9, 7],
              ],
              i: [
                [0, 0],
                [-3.5, 0],
                [0, 0],
              ],
              o: [
                [0, 0],
                [3.5, 0],
                [0, 0],
              ],
            }),
            nm: 'Mouth',
          },
          { ty: 'st', c: still([1, 1, 1, 1]), o: still(100), w: still(2.4), lc: 2, lj: 2, nm: 'Stroke' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'Pupils',
        it: [
          { ty: 'el', d: 1, s: still([4.6, 6]), p: still([-4.1, -7.8]), nm: 'LeftPupil' },
          { ty: 'el', d: 1, s: still([4.6, 6]), p: still([10.9, -7.8]), nm: 'RightPupil' },
          { ty: 'fl', c: still([0.11, 0.02, 0.05, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'Eyes',
        it: [
          { ty: 'el', d: 1, s: still([8.8, 11.2]), p: still([-5.5, -8]), nm: 'LeftEye' },
          { ty: 'el', d: 1, s: still([8.8, 11.2]), p: still([9.5, -8]), nm: 'RightEye' },
          { ty: 'fl', c: still([1, 1, 1, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'CameraPill',
        it: [
          { ty: 'rc', d: 1, s: still([11, 3]), p: still([0, -28]), r: still(1.5), nm: 'Pill' },
          { ty: 'fl', c: still([0.16, 0.03, 0.07, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'Screen',
        it: [
          { ty: 'rc', d: 1, s: still([41, 65]), p: still([0, 0]), r: still(8.5), nm: 'Face' },
          { ty: 'fl', c: still([0.87, 0.13, 0.17, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'Bezel',
        it: [
          { ty: 'rc', d: 1, s: still([48, 72]), p: still([0, 0]), r: still(11), nm: 'Frame' },
          { ty: 'fl', c: still([0.16, 0.03, 0.07, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
    ],
    { parent: walkerInd }
  );

  const shadow = shapeLayer(
    nextInd(),
    'mascot-shadow',
    {
      o: fade,
      p: animate(shadowPosFrames, EASE_IN_OUT),
      s: animate(shadowScaleFrames, EASE_IN_OUT),
    },
    [
      {
        ty: 'gr',
        nm: 'Shadow',
        it: [
          { ty: 'el', d: 1, s: still([52, 11]), p: still([0, 0]), nm: 'Oval' },
          { ty: 'fl', c: still([0.05, 0, 0.02, 1]), o: still(58), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
    ]
  );

  // Front-to-back order
  return [
    makeArm('arm-front', -20, armFrontFrames, false),
    torso,
    makeLeg('leg-front', legFrontFrames, false),
    makeLeg('leg-back', legBackFrames, true),
    makeArm('arm-back', 18, armBackFrames, true),
    walker,
    shadow,
  ];
}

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
  const logoScale = 23.6; // percent -> mark 41.1px wide, wordmark 242.1px wide
  const markFinalX = 95;
  const wordFinalX = 240;
  const tagScale = (206 / taglineAsset.w) * 100;

  let id = 0;
  const nextInd = () => ++id;

  const layers = [
    // Festive Christmas cap — automatically stripped natively Jan–Nov
    buildFestiveCapLayer(nextInd, markFinalX),

    // Kinetic O-mark
    {
      ddd: 0,
      ind: nextInd(),
      ty: 2,
      nm: 'logo-mark',
      refId: 'mark',
      sr: 1,
      ks: {
        o: animate([
          [0, [0]],
          [4, [100]],
          [DURATION, [100]],
        ]),
        r: animate(
          [
            [0, [-28]],
            [18, [0]],
            [DURATION, [0]],
          ],
          SPRING_OUT
        ),
        p: animate([
          [0, [225, CY, 0]],
          [20, [225, CY, 0]],
          [42, [markFinalX, CY, 0]],
          [DURATION, [markFinalX, CY, 0]],
        ]),
        a: still([markAsset.w / 2, markAsset.h / 2, 0]),
        s: animate(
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

    // Clip matte + masked wordmark ("gabassey®")
    shapeLayer(
      nextInd(),
      'wordmark-matte',
      {
        p: animate([
          [0, [118, CY, 0]],
          [20, [118, CY, 0]],
          [42, [244, CY, 0]],
          [DURATION, [244, CY, 0]],
        ]),
        s: animate([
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
            tr(),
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
        o: animate([
          [0, [0]],
          [22, [0]],
          [36, [100]],
          [DURATION, [100]],
        ]),
        r: still(0),
        p: animate([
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

    // Precision crimson ring trace
    shapeLayer(
      nextInd(),
      'mark-ring-trace',
      {
        o: animate([
          [0, [0]],
          [3, [95]],
          [22, [70]],
          [34, [0]],
          [DURATION, [0]],
        ]),
        r: animate([
          [0, [-90]],
          [28, [45]],
          [DURATION, [45]],
        ]),
        p: still([225, CY, 0]),
        s: animate([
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
              s: animate([
                [0, [0]],
                [16, [0]],
                [32, [100]],
                [DURATION, [100]],
              ]),
              e: animate([
                [0, [0]],
                [16, [100]],
                [DURATION, [100]],
              ]),
              o: still(0),
              m: 1,
              nm: 'Trim',
            },
            tr(),
          ],
        },
      ]
    ),

    // Crimson accent hairline
    shapeLayer(
      nextInd(),
      'accent-hairline',
      {
        o: animate([
          [0, [0]],
          [34, [0]],
          [46, [85]],
          [DURATION, [85]],
        ]),
        p: still([225, CY + 40, 0]),
        s: animate([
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
            tr(),
          ],
        },
      ]
    ),

    // High-contrast tagline
    {
      ddd: 0,
      ind: nextInd(),
      ty: 2,
      nm: 'tagline',
      refId: 'tagline',
      sr: 1,
      ks: {
        o: animate([
          [0, [0]],
          [40, [0]],
          [58, [94]],
          [DURATION, [94]],
        ]),
        r: still(0),
        p: animate([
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

    // Bouncy pure-vector Ogabassey phone mascot trotting along the horizon
    ...buildMascotLayers(nextInd),

    // Subtle drifting festive sparkles
    ...buildSparkleLayers(nextInd),

    // Glowing red horizon arc
    shapeLayer(
      nextInd(),
      'horizon-glow',
      {
        o: animate(
          [
            [0, [24]],
            [30, [60]],
            [70, [42]],
            [DURATION, [54]],
          ],
          EASE_IN_OUT
        ),
        p: still([225, 768, 0]),
        s: animate(
          [
            [0, [75, 100, 100]],
            [45, [100, 100, 100]],
            [DURATION, [100, 100, 100]],
          ],
          EASE_IN_OUT
        ),
      },
      [
        {
          ty: 'gr',
          nm: 'Horizon',
          it: [
            { ty: 'el', d: 1, s: still([540, 110]), p: still([0, 32]), nm: 'Arc' },
            {
              ty: 'gf',
              o: still(100),
              r: 1,
              t: 2,
              s: still([0, 0]),
              e: still([270, 0]),
              g: {
                p: 3,
                k: still([
                  0, 0.85, 0.08, 0.14, 0.55, 0.45, 0.02, 0.07, 1, 0.125, 0,
                  0.043, 0, 0.55, 0.55, 0.18, 1, 0,
                ]),
              },
              nm: 'Grad',
            },
            tr(),
          ],
        },
      ]
    ),

    // Ambient central crimson glow
    shapeLayer(
      nextInd(),
      'ambient-glow',
      {
        o: animate(
          [
            [0, [25]],
            [24, [72]],
            [65, [52]],
            [DURATION, [62]],
          ],
          EASE_IN_OUT
        ),
        p: still([225, CY, 0]),
        s: animate(
          [
            [0, [70, 70, 100]],
            [36, [108, 108, 100]],
            [80, [96, 96, 100]],
            [DURATION, [102, 102, 100]],
          ],
          EASE_IN_OUT
        ),
      },
      [
        {
          ty: 'gr',
          nm: 'Aura',
          it: [
            { ty: 'el', d: 1, s: still([380, 380]), p: still([0, 0]), nm: 'Circle' },
            {
              ty: 'gf',
              o: still(100),
              r: 1,
              t: 2,
              s: still([0, 0]),
              e: still([190, 0]),
              g: {
                p: 3,
                k: still([
                  0, 0.65, 0.05, 0.12, 0.5, 0.28, 0.01, 0.06, 1, 0.125, 0,
                  0.043, 0, 0.45, 0.55, 0.12, 1, 0,
                ]),
              },
              nm: 'Grad',
            },
            tr(),
          ],
        },
      ]
    ),

    // Solid #20000b background
    shapeLayer(nextInd(), 'background', { p: still([225, 438, 0]) }, [
      {
        ty: 'gr',
        nm: 'BG',
        it: [
          { ty: 'rc', d: 1, s: still([WIDTH, HEIGHT]), p: still([0, 0]), r: still(0), nm: 'Canvas' },
          { ty: 'fl', c: still([0.1255, 0, 0.0431, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
    ]),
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
