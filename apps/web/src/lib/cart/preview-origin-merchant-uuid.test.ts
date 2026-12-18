import { describe, expect, it } from 'vitest';
import { previewOriginMerchantUuid } from './preview-origin-merchant-uuid';

describe('previewOriginMerchantUuid', () => {
  it('extracts the merchant UUID only from https p-<32hex>-<build>.baci-preview.com origins', () => {
    expect(
      previewOriginMerchantUuid(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: {
            origin:
              'https://p-11111111111141118111111111111111-build5.baci-preview.com',
          },
        })
      )
    ).toBe('11111111-1111-4111-8111-111111111111');

    expect(
      previewOriginMerchantUuid(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'https://ogabassey.baci-preview.com' },
        })
      )
    ).toBeNull();
  });
});
