import { describe, expect, it } from 'vitest';
import { isCartCorsOriginBoundToMerchant } from './edge-cart-cors-merchant-binding';
import { classifyCartRequestOrigin } from './edge-cart-cors-origin';

const MERCHANT = {
  customDomain: 'ogabassey.com',
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'ogabassey',
};

function cross(origin: string) {
  const info = classifyCartRequestOrigin(
    new Request('https://api.usebaci.com/api/storefront/cart', {
      headers: { host: 'api.usebaci.com', origin },
    })
  );
  if (info.kind !== 'cross-origin') {
    throw new Error('Expected cross-origin');
  }
  return info;
}

describe('isCartCorsOriginBoundToMerchant', () => {
  it('binds cross-origin CORS strictly to the resolved merchant including retired aliases', async () => {
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://ogabassey.mybaci.store'),
        MERCHANT,
        { environment: 'production' }
      )
    ).resolves.toBe(true);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://www.ogabassey.com'),
        MERCHANT,
        { environment: 'production' }
      )
    ).resolves.toBe(true);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross(
          'https://p-11111111111141118111111111111111-rev7.baci-preview.com'
        ),
        MERCHANT,
        { environment: 'production' }
      )
    ).resolves.toBe(true);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://legacy-oga.mybaci.store'),
        MERCHANT,
        {
          environment: 'production',
          resolveAlias: async (slug) =>
            slug === 'legacy-oga' ? 'ogabassey' : null,
        }
      )
    ).resolves.toBe(true);

    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://other-store.mybaci.store'),
        MERCHANT,
        { environment: 'production' }
      )
    ).resolves.toBe(false);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross(
          'https://p-22222222222242228222222222222222-rev7.baci-preview.com'
        ),
        MERCHANT,
        { environment: 'production' }
      )
    ).resolves.toBe(false);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://ogabassey.usebaci.com'),
        MERCHANT,
        { environment: 'production' }
      )
    ).resolves.toBe(false);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://www.ogabassey.ng'),
        MERCHANT,
        {
          environment: 'production',
          resolveCustomDomainMerchantId: async (bare) =>
            bare === 'ogabassey.ng' ? MERCHANT.id : null,
        }
      )
    ).resolves.toBe(true);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://other-merchant.ng'),
        MERCHANT,
        {
          environment: 'production',
          resolveCustomDomainMerchantId: async () =>
            '22222222-2222-4222-8222-222222222222',
        }
      )
    ).resolves.toBe(false);
    await expect(
      isCartCorsOriginBoundToMerchant(
        cross('http://ogabassey.mybaci.store'),
        MERCHANT,
        { environment: 'production' }
      )
    ).resolves.toBe(false);
  });
});
