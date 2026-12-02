import { SPLASH_SCENE } from './splash-constants.mjs';

export function animateKeyframes(points, ease = SPLASH_SCENE.EASE_OUT_EXPO) {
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
