import { expect, it } from 'vitest';
import { catalogColorKey } from './catalog-color-key';

it('normalizes quoted, spaced colour labels without merging related colours', () => {
  expect(catalogColorKey(' "Space  Grey" ')).toBe('space grey');
  expect(catalogColorKey('Grey')).not.toBe('space grey');
  expect(catalogColorKey(null)).toBe('');
});
