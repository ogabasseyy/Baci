import { animateKeyframes } from './animate-keyframes.mjs';
import { createShapeLayer } from './create-shape-layer.mjs';
import { SPLASH_SCENE } from './splash-constants.mjs';

const still = (k) => ({ a: 0, k });
const { DURATION, EASE_IN_OUT } = SPLASH_SCENE;

export function buildSparkleLayers(nextInd) {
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
    return createShapeLayer(
      nextInd(),
      `sparkle-${idx + 1}`,
      {
        o: animateKeyframes(
          [
            [0, [0]],
            [14, [mid]],
            [tMid, [peak]],
            [Math.min(DURATION - 10, tMid + 28), [mid]],
            [DURATION, [peak]],
          ],
          EASE_IN_OUT
        ),
        p: animateKeyframes(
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
          ],
        },
      ]
    );
  });
}
