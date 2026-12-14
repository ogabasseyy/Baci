// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  estimateInsurancePremium,
  MYCOVER_PRODUCTS,
  normalizeMyCoverDeviceColor,
  normalizeMyCoverDeviceMake,
} from './mycover-products';

describe('mycover-products', () => {
  it('exposes laptop and gadget catalog configs', () => {
    expect(
      MYCOVER_PRODUCTS['eec0711c-1e4a-453b-a26c-2726e0a1a7cc']?.category
    ).toBe('gadget');
    expect(
      MYCOVER_PRODUCTS['5776bfc5-a387-4980-8ca4-708c0f083314']?.category
    ).toBe('laptop');
  });

  it('normalizes device makes and colors with short/missing fallbacks', () => {
    expect(normalizeMyCoverDeviceMake(undefined)).toBe('Apple');
    expect(normalizeMyCoverDeviceMake('HP')).toBe('HP Inc');
    expect(normalizeMyCoverDeviceMake('lg')).toBe('LG Electronics');
    expect(normalizeMyCoverDeviceMake('Mi')).toBe('Xiaomi');
    expect(normalizeMyCoverDeviceMake('X')).toBe('X Device');
    expect(normalizeMyCoverDeviceMake('Samsung')).toBe('Samsung');

    expect(normalizeMyCoverDeviceColor(null)).toBe('Black');
    expect(normalizeMyCoverDeviceColor('Space Black')).toBe('Black');
    expect(normalizeMyCoverDeviceColor('Natural Titanium')).toBe('Grey');
    expect(normalizeMyCoverDeviceColor('Custom')).toBe('Custom');
  });

  it('calculates rounded 5% estimated insurance premium', () => {
    expect(estimateInsurancePremium(100_000)).toEqual({
      estimated: 5000,
      range: { min: 5000, max: 5000 },
    });
    expect(estimateInsurancePremium(33_333)).toEqual({
      estimated: 1667,
      range: { min: 1667, max: 1667 },
    });
  });
});
