import { animateKeyframes } from './animate-keyframes.mjs';
import { createShapeLayer } from './create-shape-layer.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

const still = (k) => ({ a: 0, k });
const { DURATION, EASE_IN_OUT } = SPLASH_SCENE;

export function buildMascotLayers(nextInd) {
  const startFrame = 10;
  const endFrame = 103;
  const steps = 13;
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

  const fade = animateKeyframes([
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
      p: animateKeyframes(posFrames, EASE_IN_OUT),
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
    createShapeLayer(
      nextInd(),
      name,
      { o: fade, r: animateKeyframes(rotFrames, EASE_IN_OUT), p: still([0, 0, 0]) },
      [
        {
          ty: 'gr',
          nm: 'Sneaker',
          it: [
            { ty: 'rc', d: 1, s: still([20, 3.2]), p: still([4.5, 27]), r: still(1.6), nm: 'Sole' },
            { ty: 'fl', c: still(isBack ? [0.83, 0.78, 0.8, 1] : [1, 1, 1, 1]), o: still(100), r: 1, nm: 'SoleFill' },
          ],
        },
        {
          ty: 'gr',
          nm: 'ShoeTop',
          it: [
            { ty: 'rc', d: 1, s: still([19, 8.5]), p: still([4, 23]), r: still(4), nm: 'Upper' },
            { ty: 'fl', c: still(isBack ? [0.71, 0.09, 0.13, 1] : [0.9, 0.13, 0.18, 1]), o: still(100), r: 1, nm: 'UpperFill' },
          ],
        },
        {
          ty: 'gr',
          nm: 'Stem',
          it: [
            { ty: 'rc', d: 1, s: still([4.8, 22]), p: still([0, 11]), r: still(2.4), nm: 'Bar' },
            { ty: 'fl', c: still(isBack ? [0.48, 0.06, 0.1, 1] : [0.66, 0.09, 0.13, 1]), o: still(100), r: 1, nm: 'StemFill' },
          ],
        },
      ],
      { parent: walkerInd }
    );

  const makeArm = (name, x, rotFrames, isBack) =>
    createShapeLayer(
      nextInd(),
      name,
      { o: fade, r: animateKeyframes(rotFrames, EASE_IN_OUT), p: still([x, -32, 0]) },
      [
        {
          ty: 'gr',
          nm: 'Hand',
          it: [
            { ty: 'el', d: 1, s: still([9, 9]), p: still([isBack ? 10 : -10, 16]), nm: 'Glove' },
            { ty: 'fl', c: still(isBack ? [0.9, 0.85, 0.87, 1] : [1, 1, 1, 1]), o: still(100), r: 1, nm: 'GloveFill' },
          ],
        },
        {
          ty: 'gr',
          nm: 'Limb',
          it: [
            { ty: 'rc', d: 1, s: still([4.6, 17]), p: still([isBack ? 5 : -5, 8]), r: still(2.3), nm: 'Arm' },
            { ty: 'fl', c: still(isBack ? [0.55, 0.07, 0.11, 1] : [0.72, 0.09, 0.14, 1]), o: still(100), r: 1, nm: 'ArmFill' },
          ],
        },
      ],
      { parent: walkerInd }
    );

  const torso = createShapeLayer(
    nextInd(),
    'torso',
    { o: fade, r: animateKeyframes(tiltFrames, EASE_IN_OUT), p: still([0, -34, 0]) },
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
              v: [[-4, 7], [2.5, 11.5], [9, 7]],
              i: [[0, 0], [-3.5, 0], [0, 0]],
              o: [[0, 0], [3.5, 0], [0, 0]],
            }),
            nm: 'Mouth',
          },
          { ty: 'st', c: still([1, 1, 1, 1]), o: still(100), w: still(2.4), lc: 2, lj: 2, nm: 'Stroke' },
        ],
      },
      {
        ty: 'gr',
        nm: 'Pupils',
        it: [
          { ty: 'el', d: 1, s: still([4.6, 6]), p: still([-4.1, -7.8]), nm: 'LeftPupil' },
          { ty: 'el', d: 1, s: still([4.6, 6]), p: still([10.9, -7.8]), nm: 'RightPupil' },
          { ty: 'fl', c: still([0.11, 0.02, 0.05, 1]), o: still(100), r: 1, nm: 'Fill' },
        ],
      },
      {
        ty: 'gr',
        nm: 'Eyes',
        it: [
          { ty: 'el', d: 1, s: still([8.8, 11.2]), p: still([-5.5, -8]), nm: 'LeftEye' },
          { ty: 'el', d: 1, s: still([8.8, 11.2]), p: still([9.5, -8]), nm: 'RightEye' },
          { ty: 'fl', c: still([1, 1, 1, 1]), o: still(100), r: 1, nm: 'Fill' },
        ],
      },
      {
        ty: 'gr',
        nm: 'CameraPill',
        it: [
          { ty: 'rc', d: 1, s: still([11, 3]), p: still([0, -28]), r: still(1.5), nm: 'Pill' },
          { ty: 'fl', c: still([0.16, 0.03, 0.07, 1]), o: still(100), r: 1, nm: 'Fill' },
        ],
      },
      {
        ty: 'gr',
        nm: 'Screen',
        it: [
          { ty: 'rc', d: 1, s: still([41, 65]), p: still([0, 0]), r: still(8.5), nm: 'Face' },
          { ty: 'fl', c: still([0.87, 0.13, 0.17, 1]), o: still(100), r: 1, nm: 'Fill' },
        ],
      },
      {
        ty: 'gr',
        nm: 'Bezel',
        it: [
          { ty: 'rc', d: 1, s: still([48, 72]), p: still([0, 0]), r: still(11), nm: 'Frame' },
          { ty: 'fl', c: still([0.16, 0.03, 0.07, 1]), o: still(100), r: 1, nm: 'Fill' },
        ],
      },
    ],
    { parent: walkerInd }
  );

  const shadow = createShapeLayer(
    nextInd(),
    'mascot-shadow',
    {
      o: fade,
      p: animateKeyframes(shadowPosFrames, EASE_IN_OUT),
      s: animateKeyframes(shadowScaleFrames, EASE_IN_OUT),
    },
    [
      {
        ty: 'gr',
        nm: 'Shadow',
        it: [
          { ty: 'el', d: 1, s: still([52, 11]), p: still([0, 0]), nm: 'Oval' },
          { ty: 'fl', c: still([0.05, 0, 0.02, 1]), o: still(58), r: 1, nm: 'Fill' },
        ],
      },
    ]
  );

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
