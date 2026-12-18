import { SPLASH_SCENE } from './splash-constants.mjs';

const still = (k) => ({ a: 0, k });

const defaultGroupTransform = () => ({
  ty: 'tr',
  p: still([0, 0]),
  a: still([0, 0]),
  s: still([100, 100]),
  r: still(0),
  o: still(100),
});

export function createShapeLayer(ind, name, ks, groups, extra = {}) {
  const shapes = groups.map((group) =>
    group.ty === 'gr' && !group.it.some((item) => item.ty === 'tr')
      ? { ...group, it: [...group.it, defaultGroupTransform()] }
      : group
  );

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
    op: SPLASH_SCENE.DURATION,
    st: 0,
    bm: 0,
    ...extra,
  };
}
