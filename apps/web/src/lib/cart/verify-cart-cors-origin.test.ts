import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAnonRpc = vi.fn();

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({ rpc: mockAnonRpc }),
}));

import { resolveVerifiedCartCorsOrigin } from './verify-cart-cors-origin';

const MERCHANT = {
  customDomain: 'ogabassey.com',
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'ogabassey',
};

describe('resolveVerifiedCartCorsOrigin', () => {
  beforeEach(() => {
    mockAnonRpc.mockReset();
  });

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

  it('uses the default anonymous RPC fallback for secondary custom domains and fails closed on mismatch or error', async () => {
    mockAnonRpc.mockResolvedValueOnce({
      data: [
        {
          business_name: 'Ogabassey',
          custom_domain: 'www.ogabassey.ng',
          id: MERCHANT.id,
          is_published: true,
          slug: MERCHANT.slug,
        },
      ],
      error: null,
    });

    await expect(
      resolveVerifiedCartCorsOrigin(
        new Request(
          'https://api.usebaci.com/api/storefront/cart/bootstrap?merchantSlug=ogabassey',
          {
            headers: {
              host: 'api.usebaci.com',
              origin: 'https://www.ogabassey.ng',
            },
          }
        ),
        MERCHANT,
        {
          environment: 'production',
          resolveAlias: async () => null,
        }
      )
    ).resolves.toEqual({
      allowed: true,
      crossOrigin: 'https://www.ogabassey.ng',
    });

    mockAnonRpc.mockResolvedValueOnce({
      data: [
        {
          business_name: 'Ogabassey',
          custom_domain: 'ogabassey.com',
          id: MERCHANT.id,
          is_published: true,
          slug: MERCHANT.slug,
        },
      ],
      error: null,
    });

    await expect(
      resolveVerifiedCartCorsOrigin(
        new Request(
          'https://api.usebaci.com/api/storefront/cart/bootstrap?merchantSlug=ogabassey',
          {
            headers: {
              host: 'api.usebaci.com',
              origin: 'https://spoofed.ng',
            },
          }
        ),
        MERCHANT,
        {
          environment: 'production',
          resolveAlias: async () => null,
        }
      )
    ).resolves.toEqual({ allowed: false });

    mockAnonRpc.mockResolvedValueOnce({ data: [], error: null });

    await expect(
      resolveVerifiedCartCorsOrigin(
        new Request(
          'https://api.usebaci.com/api/storefront/cart/bootstrap?merchantSlug=ogabassey',
          {
            headers: {
              host: 'api.usebaci.com',
              origin: 'https://unknown-domain.ng',
            },
          }
        ),
        MERCHANT,
        {
          environment: 'production',
          resolveAlias: async () => null,
        }
      )
    ).resolves.toEqual({ allowed: false });

    mockAnonRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'rpc timeout' },
    });

    await expect(
      resolveVerifiedCartCorsOrigin(
        new Request(
          'https://api.usebaci.com/api/storefront/cart/bootstrap?merchantSlug=ogabassey',
          {
            headers: {
              host: 'api.usebaci.com',
              origin: 'https://transient-error.ng',
            },
          }
        ),
        MERCHANT,
        {
          environment: 'production',
          resolveAlias: async () => null,
        }
      )
    ).resolves.toEqual({ allowed: false });
  });
});
