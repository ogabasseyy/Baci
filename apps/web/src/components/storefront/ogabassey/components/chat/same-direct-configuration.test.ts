import { expect, it } from 'vitest';
import { variants } from './direct-option.test-support';
import { sameConfiguration } from './same-direct-configuration';

it('requires the same condition and attributes', () => {
  expect(sameConfiguration(variants[0], { ...variants[0] })).toBe(true);
  expect(sameConfiguration(variants[1], variants[2])).toBe(false);
  expect(sameConfiguration(variants[2], variants[3])).toBe(false);
});
it('accepts equivalent axis spelling while rejecting conflicting values and aliases', () => {
  const changed = {
    ...variants[0],
    attributes: { colour: 'Red', storageCapacity: '128GB' },
  };
  expect(sameConfiguration(variants[0], changed)).toBe(true);
  expect(
    sameConfiguration(variants[0], {
      ...changed,
      attributes: { ...changed.attributes, colour: 'Black' },
    })
  ).toBe(false);
  expect(
    sameConfiguration(variants[0], {
      ...changed,
      attributes: { Color: 'Red', Colour: 'Red' },
    })
  ).toBe(false);
});
