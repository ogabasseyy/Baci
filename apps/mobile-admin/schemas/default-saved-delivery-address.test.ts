import { describe, expect, it } from 'vitest';
import { defaultSavedDeliveryAddressSchema } from './default-saved-delivery-address';

describe('defaultSavedDeliveryAddressSchema', () => {
  it('accepts legacy entries without a default flag and keeps the saved phone', () => {
    expect(
      defaultSavedDeliveryAddressSchema.parse({
        address: '  Plot 14  ',
        phone: '08012345678',
      })
    ).toEqual({ address: 'Plot 14', phone: '08012345678' });
  });

  it('treats non-string phone values as missing so valid addresses remain usable', () => {
    expect(
      defaultSavedDeliveryAddressSchema.safeParse({
        address: 'Plot 14',
        phone: 8012345678,
      })
    ).toMatchObject({
      success: true,
      data: { address: 'Plot 14', phone: undefined },
    });
  });

  it('ignores non-string optional country and postal metadata instead of rejecting valid addresses', () => {
    expect(
      defaultSavedDeliveryAddressSchema.safeParse({
        address: 'Plot 14',
        city: 'Ikeja',
        state: 'Lagos',
        country: 123,
        country_code: null,
        postal_code: 100001,
      })
    ).toMatchObject({
      success: true,
      data: {
        address: 'Plot 14',
        city: 'Ikeja',
        state: 'Lagos',
        country: undefined,
        country_code: undefined,
        postal_code: undefined,
      },
    });
  });

  it.each([
    { address: ' ' },
    { address: 'Plot 14', is_default: 'yes' },
  ])('rejects invalid saved entry %o', (address) => {
    expect(defaultSavedDeliveryAddressSchema.safeParse(address).success).toBe(
      false
    );
  });
});
