import { describe, expect, it } from 'vitest';
import { resolveVerifiedCartCorsOrigin } from './verify-cart-cors-origin';

const MERCHANT = {
  customDomain: 'ogabassey.com',
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'ogabassey',
};

describe('resolveVerifiedCartCorsOrigin', () => {
  it('admits matching edge origins on shared API hosts and rejects cross-merchant origins', async () => {
    await expect(
      resolveVerifiedCartCorsOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://ogabassey.mybaci.store',
          },
        }),
        MERCHANT,
        {
          environment: 'production',
          resolveAlias: async () => null,
        }
      )
    ).resolves.toEqual({
      allowed: true,
      crossOrigin: 'https://ogabassey.mybaci.store',
    });

    await expect(
      resolveVerifiedCartCorsOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://other-store.mybaci.store',
          },
        }),
        MERCHANT,
        {
          environment: 'production',
          resolveAlias: async () => null,
        }
      )
    ).resolves.toEqual({ allowed: false });
  });
});
