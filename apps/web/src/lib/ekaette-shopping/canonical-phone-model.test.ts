import { expect, it } from 'vitest';
import { canonicalPhoneModel } from './canonical-phone-model';

it('accepts a complete phone identifier without accessories or additional devices', () => {
  expect(canonicalPhoneModel('Samsung Galaxy S24')).toBe('galaxy s24');
  expect(canonicalPhoneModel('iPhone 12 case')).toBeUndefined();
  expect(canonicalPhoneModel('iPhone 11 and iPhone 12')).toBeUndefined();
});
