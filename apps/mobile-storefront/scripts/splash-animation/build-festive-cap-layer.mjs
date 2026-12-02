import { animateKeyframes } from './animate-keyframes.mjs';
import { createShapeLayer } from './create-shape-layer.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

const still = (k) => ({ a: 0, k });
const { CY, DURATION, EASE_IN_OUT } = SPLASH_SCENE;

export function buildFestiveCapLayer(nextInd, markFinalX) {
  // Single self-contained "festive-cap" layer so native iOS/Android strip it
  // automatically outside Gregorian December (Jan–Nov) and show it Dec 1–31.
  return createShapeLayer(
    nextInd(),
    'festive-cap',
    {
      o: animateKeyframes([
        [0, [0]],
        [36, [0]],
        [41, [100]],
        [DURATION, [100]],
      ]),
      p: animateKeyframes([
        [0, [markFinalX - 2, CY - 78, 0]],
        [36, [markFinalX - 2, CY - 78, 0]],
        [48, [markFinalX - 2, CY - 19, 0]],
        [53, [markFinalX - 2, CY - 22, 0]],
        [58, [markFinalX - 2, CY - 19.5, 0]],
        [DURATION, [markFinalX - 2, CY - 19.5, 0]],
      ]),
      r: animateKeyframes([
        [0, [-30]],
        [36, [-30]],
        [48, [-10]],
        [54, [-18]],
        [60, [-14]],
        [DURATION, [-14]],
      ]),
      s: animateKeyframes(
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
        ],
      },
      {
        ty: 'gr',
        nm: 'Brim',
        it: [
          { ty: 'rc', d: 1, s: still([33, 7.5]), p: still([0, 0]), r: still(3.8), nm: 'Pill' },
          { ty: 'fl', c: still([1, 1, 1, 1]), o: still(100), r: 1, nm: 'Fill' },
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
              v: [[-14, 0], [8, -19], [17, -4], [6, -7], [14, 0]],
              i: [[0, 0], [-10, -4], [1, -4], [4, -3], [-1, -1]],
              o: [[1, -15], [7, 3], [-2, -5], [4, 3], [0, 0]],
            }),
            nm: 'Cone',
          },
          { ty: 'fl', c: still([0.88, 0.13, 0.18, 1]), o: still(100), r: 1, nm: 'Fill' },
        ],
      },
    ]
  );
}
