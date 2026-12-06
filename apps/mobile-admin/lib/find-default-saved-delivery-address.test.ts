import { describe, expect, it } from 'vitest';
import { findDefaultSavedDeliveryAddress } from './find-default-saved-delivery-address';

describe('findDefaultSavedDeliveryAddress', () => {
  it('uses an eligible explicit default before the first eligible legacy address', () => {
    expect(
      findDefaultSavedDeliveryAddress(
        [
          { address: 'Plot 1', city: 'Ikeja' },
          { is_default: true, address: 'Plot 2' },
          { is_default: true, address: ' Plot 3 ', city: 'Ikeja' },
        ],
        ({ city }) => Boolean(city)
      )?.address
    ).toBe('Plot 3');
  });

  it('falls back to the first usable entry without an explicit default', () => {
    expect(
      findDefaultSavedDeliveryAddress([
        null,
        { address: '   ' },
        { address: 'Plot 1' },
        { address: 'Plot 2' },
      ])?.address
    ).toBe('Plot 1');
    expect(findDefaultSavedDeliveryAddress(null)).toBeUndefined();
  });

  it('sanitizes locality, country, and postal metadata before matching', () => {
    expect(
      findDefaultSavedDeliveryAddress(
        [
          {
            address: 'Plot 1',
            city: '<b>Ikeja</b>',
            country: '<script>Nigeria</script>',
            country_code: '<b>NG</b>',
            postal_code: ' 100001\0 ',
            state: ' La\0gos ',
          },
        ],
        ({ city, state }) => city === 'Ikeja' && state === 'Lagos'
      )
    ).toMatchObject({
      city: 'Ikeja',
      country: 'Nigeria',
      country_code: 'NG',
      postal_code: '100001',
      state: 'Lagos',
    });
  });

  it('treats punctuation-only and non-string saved phones as missing without dropping the address', () => {
    expect(
      findDefaultSavedDeliveryAddress([{ address: 'Plot 1', phone: '---()' }])
        ?.phone
    ).toBeUndefined();
    expect(
      findDefaultSavedDeliveryAddress([
        { address: 'Plot 2', city: 'Ikeja', phone: 8012345678 },
        { address: 'Plot 3', city: 'Yaba', phone: { raw: '08012345678' } },
      ])
    ).toMatchObject({ address: 'Plot 2', city: 'Ikeja', phone: undefined });
    expect(
      findDefaultSavedDeliveryAddress([
        { address: 'Plot 3', city: 'Yaba', phone: { raw: '08012345678' } },
      ])
    ).toMatchObject({ address: 'Plot 3', city: 'Yaba', phone: undefined });
  });

  it('preserves older addresses with missing or nonstring full_name while sanitizing valid names', () => {
    expect(
      findDefaultSavedDeliveryAddress([{ address: 'Plot 1' }])
    ).toMatchObject({ address: 'Plot 1', full_name: undefined });
    expect(
      findDefaultSavedDeliveryAddress([{ address: 'Plot 2', full_name: 12345 }])
    ).toMatchObject({ address: 'Plot 2', full_name: undefined });
    expect(
      findDefaultSavedDeliveryAddress([
        { address: 'Plot 3', full_name: { first: 'Ada' } },
      ])
    ).toMatchObject({ address: 'Plot 3', full_name: undefined });
    expect(
      findDefaultSavedDeliveryAddress([
        { address: 'Plot 4', full_name: '  <b>Ada</b>\0 Okafor  ' },
      ])
    ).toMatchObject({ address: 'Plot 4', full_name: 'Ada Okafor' });
  });
});
