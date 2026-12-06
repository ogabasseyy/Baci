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

  it.each([
    { address: ' ' },
    { address: 'Plot 14', is_default: 'yes' },
  ])('rejects invalid saved entry %o', (address) => {
    expect(defaultSavedDeliveryAddressSchema.safeParse(address).success).toBe(
      false
    );
  });
});
