import { expect, it } from 'vitest';
import { modules, nav } from './portal-data';

it('provides navigation for every commerce module without duplicate anchors', () => {
  const ids = nav.flatMap(([, links]) => links.map(([id]) => id));
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toEqual(expect.arrayContaining(modules.map(([id]) => id)));
});
