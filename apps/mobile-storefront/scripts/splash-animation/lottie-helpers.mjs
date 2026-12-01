export const WIDTH = 450;
export const HEIGHT = 876;
export const FPS = 30;
export const DURATION = 105; // 3.5s @ 30fps
export const CY = 418;

export const EASE_OUT_EXPO = {
  i: { x: [0.16], y: [1] },
  o: { x: [0.3], y: [0] },
};
export const EASE_IN_OUT = {
  i: { x: [0.42], y: [1] },
  o: { x: [0.58], y: [0] },
};
export const SPRING_OUT = {
  i: { x: [0.18], y: [1] },
  o: { x: [0.22], y: [0] },
};

export const still = (k) => ({ a: 0, k });

export const tr = () => ({
  ty: 'tr',
  p: still([0, 0]),
  a: still([0, 0]),
  s: still([100, 100]),
  r: still(0),
  o: still(100),
});

export function animate(points, ease = EASE_OUT_EXPO) {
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

export function shapeLayer(ind, name, ks, shapes, extra = {}) {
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
