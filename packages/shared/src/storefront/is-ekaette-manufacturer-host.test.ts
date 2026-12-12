import { expect, it } from 'vitest';
import { isEkaetteManufacturerHost } from './is-ekaette-manufacturer-host';

it('requires an exact manufacturer domain boundary', () => {
  expect(isEkaetteManufacturerHost('support.apple.com')).toBe(true);
  expect(isEkaetteManufacturerHost('apple.com.example.com')).toBe(false);
  expect(isEkaetteManufacturerHost('support.google.com')).toBe(true);
  expect(isEkaetteManufacturerHost('www.google.com')).toBe(false);
  expect(isEkaetteManufacturerHost('support.apple.com', 'samsung.com')).toBe(
    false
  );
});
