import {
  animate,
  CY,
  DURATION,
  EASE_IN_OUT,
  shapeLayer,
  still,
  tr,
} from './lottie-helpers.mjs';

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
            {
              ty: 'el',
              d: 1,
              s: still([r * 2, r * 2]),
              p: still([0, 0]),
              nm: 'Core',
            },
            { ty: 'fl', c: still(color), o: still(100), r: 1, nm: 'Fill' },
            tr(),
          ],
        },
      ]
    );
  });
}

export function buildFestiveCapLayer(nextInd, markFinalX) {
  // Single self-contained "festive-cap" layer so native iOS/Android strip it
  // automatically outside Gregorian December (Jan–Nov) and show it Dec 1–31.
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
          {
            ty: 'el',
            d: 1,
            s: still([8.8, 8.8]),
            p: still([17.5, -3.5]),
            nm: 'Ball',
          },
          { ty: 'fl', c: still([1, 1, 1, 1]), o: still(100), r: 1, nm: 'Fill' },
          tr(),
        ],
      },
      {
        ty: 'gr',
        nm: 'Brim',
        it: [
          {
            ty: 'rc',
            d: 1,
            s: still([33, 7.5]),
            p: still([0, 0]),
            r: still(3.8),
            nm: 'Pill',
          },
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
          {
            ty: 'fl',
            c: still([0.88, 0.13, 0.18, 1]),
            o: still(100),
            r: 1,
            nm: 'Fill',
          },
          tr(),
        ],
      },
    ]
  );
}
