import { afterEach, describe, expect, it } from 'vitest';
import { resolvePreResolutionQuotaCorsOrigin } from './pre-resolution-quota-cors-origin';
import { warmCartCorsCustomDomains } from './warm-cart-cors-custom-domains';

describe('resolvePreResolutionQuotaCorsOrigin', () => {
  afterEach(() => {
    warmCartCorsCustomDomains.clear();
  });

  it('admits edge, valid preview, and warm custom-domain origins on shared API hosts while rejecting cold/unmapped origins and browsable storefront hosts', () => {
    expect(
      resolvePreResolutionQuotaCorsOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://ogabassey.mybaci.store',
          },
        }),
        '/api/storefront/cart/bootstrap',
        'production'
      )
    ).toBe('https://ogabassey.mybaci.store');

    expect(
      resolvePreResolutionQuotaCorsOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://p-not-a-uuid-build1.baci-preview.com',
          },
        }),
        '/api/storefront/cart/bootstrap',
        'production'
      )
    ).toBeNull();

    expect(
      resolvePreResolutionQuotaCorsOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
          headers: { host: 'api.usebaci.com', origin: 'https://ogabassey.com' },
        }),
        '/api/storefront/cart/bootstrap',
        'production'
      )
    ).toBeNull();

    warmCartCorsCustomDomains.setPositive('ogabassey.com', 'ogabassey');
    expect(
      resolvePreResolutionQuotaCorsOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://www.ogabassey.com',
          },
        }),
        '/api/storefront/cart/bootstrap',
        'production'
      )
    ).toBe('https://www.ogabassey.com');

    expect(
      resolvePreResolutionQuotaCorsOrigin(
        new Request(
          'https://ogabassey.usebaci.com/api/storefront/cart/bootstrap',
          {
            headers: {
              host: 'ogabassey.usebaci.com',
              origin: 'https://ogabassey.mybaci.store',
            },
          }
        ),
        '/api/storefront/cart/bootstrap',
        'production'
      )
    ).toBeNull();
  });
});
