import { expect, it } from 'vitest';
import { variants } from './direct-option.test-support';
import { sameConfiguration } from './same-direct-configuration';

it('requires the same condition and attributes', () => {
  expect(sameConfiguration(variants[0], { ...variants[0] })).toBe(true);
  expect(sameConfiguration(variants[1], variants[2])).toBe(false);
  expect(sameConfiguration(variants[2], variants[3])).toBe(false);
});
