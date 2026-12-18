import { describe, expect, it } from 'vitest';
import { originMerchantHint } from './origin-merchant-hint';

describe('originMerchantHint', () => {
  it('extracts merchant slug from isolated mybaci.store and slug baci-preview.com origins', () => {
    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'https://ogabassey.mybaci.store' },
        })
      )
    ).toBe('ogabassey');

    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'https://ogabassey.baci-preview.com' },
        })
      )
    ).toBe('ogabassey');
  });

  it('extracts bare custom domain from verified https custom-domain origins', () => {
    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'https://www.Ogabassey.com' },
        })
      )
    ).toBe('ogabassey.com');
  });

  it('extracts canonical merchant UUID from p-<32hex>-<build>.baci-preview.com origins', () => {
    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: {
            origin:
              'https://p-11111111111141118111111111111111-build1.baci-preview.com',
          },
        })
      )
    ).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('returns null for malformed p- preview origins, non-https origins, reserved subdomains, or missing Origin', () => {
    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: {
            origin: 'https://p-not-a-valid-uuid-build1.baci-preview.com',
          },
        })
      )
    ).toBeNull();
    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'http://ogabassey.mybaci.store' },
        })
      )
    ).toBeNull();
    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'https://api.mybaci.store' },
        })
      )
    ).toBeNull();
    expect(
      originMerchantHint(
        new Request('https://api.usebaci.com/api/storefront/cart')
      )
    ).toBeNull();
  });
});
