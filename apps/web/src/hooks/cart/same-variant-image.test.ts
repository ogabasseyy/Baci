import { expect, it } from 'vitest';
import { sameVariantImage as same } from './same-variant-image';

it('never substitutes a missing, differently coloured, or newly versioned photo', () => {
  const original =
    'https://cdn.ogabassey.com/core-assets/products/blue.png?v=2';
  expect(
    same(original, '/cdn-image/width=384/core-assets/products/blue.png?v=2')
  ).toBe(true);
  expect(same(undefined, undefined)).toBe(true);
  expect(same(undefined, original)).toBe(false);
  expect(same(original, original.replace('blue', 'red'))).toBe(false);
  expect(same(original, original.replace('v=2', 'v=1'))).toBe(false);
});
