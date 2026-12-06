import { expect, it } from 'vitest';
import { getEkaetteManufacturerDomain } from './ekaette-manufacturer-domains';

it('resolves catalog brand aliases', () => {
  expect(getEkaetteManufacturerDomain(' Redmi ')).toBe('mi.com');
  expect(getEkaetteManufacturerDomain('Google')).toBe('support.google.com');
  expect(getEkaetteManufacturerDomain('Unknown')).toBeUndefined();
});
