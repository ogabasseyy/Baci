import { expect, it } from 'vitest';
import { sameOptions } from './same-options';

it('compares normalized options independent of order', () => {
  expect(sameOptions([128, 256], [256, 128])).toBe(true);
  expect(sameOptions(['used'], ['new'])).toBe(false);
  expect(sameOptions(['blue'], [])).toBe(false);
});
it('does not let a duplicate displace an alternative', () => {
  expect(sameOptions(['black', 'black'], ['black', 'white'])).toBe(false);
});
