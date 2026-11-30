import { describe, expect, it } from 'vitest';
import {
  classifyCartRequestOrigin,
  extractPreviewMerchantUuid,
  isBaciPreviewOrigin,
  isCartCorsOriginBoundToMerchant,
} from './edge-cart-cors-origin';

const MERCHANT = {
  customDomain: 'ogabassey.com',
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'ogabassey',
};

describe('edge-cart-cors-origin', () => {
  it('classifies absent, same-origin, invalid, and cross-origin requests', () => {
    expect(
      classifyCartRequestOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart')
      )
    ).toEqual({ kind: 'none' });

    expect(
      classifyCartRequestOrigin(
        new Request('https://ogabassey.usebaci.com/api/storefront/cart', {
          headers: {
            host: 'ogabassey.usebaci.com',
            origin: 'https://ogabassey.usebaci.com',
          },
        })
      )
    ).toEqual({ kind: 'same-origin' });

    expect(
      classifyCartRequestOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'null' },
        })
      )
    ).toEqual({ kind: 'invalid' });
  });

  it('extracts UUID from collision-free p-<32hex>-<build> preview subdomains', () => {
    expect(
      extractPreviewMerchantUuid('p-11111111111141118111111111111111-build99')
    ).toBe(MERCHANT.id);
    expect(extractPreviewMerchantUuid('ogabassey--evil')).toBeNull();
  });

  it('detects isolated https baci-preview.com origins only', () => {
    expect(
      isBaciPreviewOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'https://ogabassey.baci-preview.com' },
        })
      )
    ).toBe(true);
    expect(
      isBaciPreviewOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'https://ogabassey.mybaci.store' },
        })
      )
    ).toBe(false);
  });

  it('binds cross-origin CORS strictly to the resolved merchant', () => {
    const cross = (origin: string) => {
      const info = classifyCartRequestOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { host: 'api.usebaci.com', origin },
        })
      );
      if (info.kind !== 'cross-origin') {
        throw new Error('Expected cross-origin');
      }
      return info;
    };

    expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://ogabassey.mybaci.store'),
        MERCHANT,
        { environment: 'production' }
      )
    ).toBe(true);
    expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://www.ogabassey.com'),
        MERCHANT,
        { environment: 'production' }
      )
    ).toBe(true);
    expect(
      isCartCorsOriginBoundToMerchant(
        cross(
          'https://p-11111111111141118111111111111111-rev7.baci-preview.com'
        ),
        MERCHANT,
        { environment: 'production' }
      )
    ).toBe(true);
    expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://legacy-oga.mybaci.store'),
        MERCHANT,
        { environment: 'production', matchedAliasSlug: 'legacy-oga' }
      )
    ).toBe(true);

    // Rejects cross-tenant, usebaci.com cross-origin, and plain HTTP
    expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://other-store.mybaci.store'),
        MERCHANT,
        { environment: 'production' }
      )
    ).toBe(false);
    expect(
      isCartCorsOriginBoundToMerchant(
        cross(
          'https://p-22222222222242228222222222222222-rev7.baci-preview.com'
        ),
        MERCHANT,
        { environment: 'production' }
      )
    ).toBe(false);
    expect(
      isCartCorsOriginBoundToMerchant(
        cross('https://ogabassey.usebaci.com'),
        MERCHANT,
        { environment: 'production' }
      )
    ).toBe(false);
    expect(
      isCartCorsOriginBoundToMerchant(
        cross('http://ogabassey.mybaci.store'),
        MERCHANT,
        { environment: 'production' }
      )
    ).toBe(false);
  });
});
