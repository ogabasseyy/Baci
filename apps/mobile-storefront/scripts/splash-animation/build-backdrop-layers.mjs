import { animateKeyframes } from './animate-keyframes.mjs';
import { createShapeLayer } from './create-shape-layer.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

const still = (k) => ({ a: 0, k });
const { CY, DURATION, EASE_IN_OUT, HEIGHT, WIDTH } = SPLASH_SCENE;

export function buildBackdropLayers(nextInd) {
  return [
    createShapeLayer(
      nextInd(),
      'horizon-glow',
      {
        o: animateKeyframes([[0, [24]], [30, [60]], [70, [42]], [DURATION, [54]]], EASE_IN_OUT),
        p: still([225, 768, 0]),
        s: animateKeyframes([[0, [75, 100, 100]], [45, [100, 100, 100]], [DURATION, [100, 100, 100]]], EASE_IN_OUT),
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
          ],
        },
      ]
    ),

    createShapeLayer(
      nextInd(),
      'ambient-glow',
      {
        o: animateKeyframes([[0, [25]], [24, [72]], [65, [52]], [DURATION, [62]]], EASE_IN_OUT),
        p: still([225, CY, 0]),
        s: animateKeyframes(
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
          ],
        },
      ]
    ),

    createShapeLayer(nextInd(), 'background', { p: still([225, 438, 0]) }, [
      {
        ty: 'gr',
        nm: 'BG',
        it: [
          { ty: 'rc', d: 1, s: still([WIDTH, HEIGHT]), p: still([0, 0]), r: still(0), nm: 'Canvas' },
          { ty: 'fl', c: still([0.1255, 0, 0.0431, 1]), o: still(100), r: 1, nm: 'Fill' },
        ],
      },
    ]),
  ];
}
