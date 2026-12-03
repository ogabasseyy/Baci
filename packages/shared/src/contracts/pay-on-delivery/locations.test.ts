import { describe, expect, it } from 'vitest';
import {
  getPayOnDeliverySubdivisionLabel,
  getPayOnDeliverySubdivisions,
  normalizePayOnDeliveryCountryCode,
  payOnDeliveryLocationInputSchema,
  resolvePayOnDeliverySubdivisionCode,
} from './locations';

describe('pay-on-delivery location contracts', () => {
  it('normalizes country names and ISO codes consistently', () => {
    expect(normalizePayOnDeliveryCountryCode('Nigeria')).toBe('NG');
    expect(normalizePayOnDeliveryCountryCode('ng')).toBe('NG');
    expect(normalizePayOnDeliveryCountryCode('UAE')).toBe('AE');
    expect(normalizePayOnDeliveryCountryCode('United Kingdom')).toBe('GB');
    expect(normalizePayOnDeliveryCountryCode('UK')).toBe('GB');
    expect(normalizePayOnDeliveryCountryCode('constructor')).toBeNull();
    expect(normalizePayOnDeliveryCountryCode('')).toBeNull();
  });

  it('resolves Nigerian, Indian, and UAE subdivision names, aliases, and suffixes', () => {
    expect(resolvePayOnDeliverySubdivisionCode('NG', 'Lagos')).toBe('NG-LA');
    expect(resolvePayOnDeliverySubdivisionCode('Nigeria', 'Lagos State')).toBe(
      'NG-LA'
    );
    expect(resolvePayOnDeliverySubdivisionCode('NG', 'FCT - Abuja')).toBe(
      'NG-FC'
    );
    expect(resolvePayOnDeliverySubdivisionCode('NG', 'NG-RI')).toBe('NG-RI');
    expect(resolvePayOnDeliverySubdivisionCode('NG', 'NG LA')).toBeNull();
    expect(resolvePayOnDeliverySubdivisionCode('IN', 'New Delhi')).toBe(
      'IN-DL'
    );
    expect(resolvePayOnDeliverySubdivisionCode('IN', 'Andaman Nicobar')).toBe(
      'IN-AN'
    );
    expect(resolvePayOnDeliverySubdivisionCode('AE', 'Dubai')).toBe('AE-DU');
    expect(resolvePayOnDeliverySubdivisionCode('NG', 'Unknown')).toBeNull();
  });

  it('returns subdivisions and display labels for supported countries', () => {
    expect(getPayOnDeliverySubdivisions('NG')).toHaveLength(37);
    expect(getPayOnDeliverySubdivisionLabel('NG-LA')).toBe('Lagos');
    expect(getPayOnDeliverySubdivisionLabel('NG-FC')).toBe('Abuja (FCT)');
  });

  it('validates location input shapes strictly', () => {
    expect(
      payOnDeliveryLocationInputSchema.safeParse({
        locationType: 'subdivision',
        countryCode: 'NG',
        subdivisionCode: 'NG-LA',
      }).success
    ).toBe(true);

    expect(
      payOnDeliveryLocationInputSchema.safeParse({
        locationType: 'subdivision',
        countryCode: 'NG',
        subdivisionCode: 'IN-DL',
      }).success
    ).toBe(false);

    expect(
      payOnDeliveryLocationInputSchema.safeParse({
        locationType: 'shipping_zone',
        shippingZoneId: '11111111-1111-4111-8111-111111111111',
      }).success
    ).toBe(true);

    expect(
      payOnDeliveryLocationInputSchema.safeParse({
        locationType: 'shipping_zone',
        shippingZoneId: '11111111-1111-4111-8111-111111111111',
        countryCode: 'NG',
      }).success
    ).toBe(false);
  });
});
