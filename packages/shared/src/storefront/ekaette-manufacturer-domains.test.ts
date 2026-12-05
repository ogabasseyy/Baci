import { expect, it } from 'vitest';
import {
  getEkaetteManufacturerDomain,
  isEkaetteManufacturerHost,
} from './ekaette-manufacturer-domains';

it('resolves catalog brand aliases and requires an exact domain boundary', () => {
  expect(getEkaetteManufacturerDomain(' Redmi ')).toBe('mi.com');
  expect(isEkaetteManufacturerHost('support.apple.com')).toBe(true);
  expect(isEkaetteManufacturerHost('apple.com.example.com')).toBe(false);
  expect(isEkaetteManufacturerHost('support.apple.com', 'samsung.com')).toBe(
    false
  );
});
