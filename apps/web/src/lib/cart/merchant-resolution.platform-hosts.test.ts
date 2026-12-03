import { describe, expect, it, vi } from 'vitest';
import { resolveCartMerchant } from './request-context';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

function merchantRow(overrides: Record<string, unknown> = {}) {
  return {
    business_name: 'Oga Store',
    custom_domain: null,
    id: MERCHANT_ID,
    is_published: true,
    slug: 'ogabassey',
    ...overrides,
  };
}

function rpcClientReturning(rows: unknown, error: unknown = null) {
  return {
    rpc: vi.fn(async () => ({ data: rows, error })),
  };
}

describe('resolveCartMerchant deployment, dedicated, and platform API hosts', () => {
  it('follows a retired slug carried by a trusted proxy header', async () => {
    const request = new Request(
      'https://old-slug.usebaci.com/api/storefront/cart',
      { headers: { 'x-merchant-slug': 'old-slug' } }
    );
    const client = {
      rpc: vi.fn(async (_name: string, args: { p_identifier: string }) => ({
        data: args.p_identifier === 'ogabassey' ? [merchantRow()] : [],
        error: null,
      })),
    };

    const result = await resolveCartMerchant(request, {
      resolveAlias: async (slug) => (slug === 'old-slug' ? 'ogabassey' : null),
      rootDomain: 'usebaci.com',
      rpcClient: client,
    });

    expect(result.ok).toBe(true);
  });

  it('does not let a client hint select a merchant on Vercel deployment hosts', async () => {
    const rpc = vi.fn(async () => ({ data: [merchantRow()], error: null }));
    const request = new Request(
      'https://baci-git-shared-cart-ogabassey.vercel.app/api/storefront/cart?merchantSlug=ogabassey'
    );

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: { rpc },
    });

    expect(result).toEqual({ error: 'merchant_unresolved', ok: false });
    expect(rpc).not.toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      expect.objectContaining({ p_identifier: 'ogabassey' })
    );
  });

  it('rejects unpublished stores without revealing internals', async () => {
    const request = new Request(
      'https://api.usebaci.com/api/storefront/cart?merchantSlug=ogabassey'
    );

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow({ is_published: false })]),
    });

    expect(result).toEqual({ error: 'merchant_unavailable', ok: false });
  });

  it('resolves unpublished stores for teardown when allowed', async () => {
    const request = new Request(
      'https://api.usebaci.com/api/storefront/cart/session/revoke?merchantSlug=ogabassey'
    );

    const result = await resolveCartMerchant(request, {
      allowUnpublished: true,
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow({ is_published: false })]),
    });

    expect(result.ok).toBe(true);
  });

  it('fails closed with a retryable code when merchant lookup errors', async () => {
    const request = new Request(
      'https://api.usebaci.com/api/storefront/cart?merchantSlug=ogabassey'
    );

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning(null, { message: 'db down' }),
    });

    expect(result).toEqual({ error: 'temporarily_unavailable', ok: false });
  });

  it('does not let a query merchant override a storefront host', async () => {
    const client = rpcClientReturning([merchantRow()]);
    const result = await resolveCartMerchant(
      new Request(
        'https://other-store.usebaci.com/api/storefront/cart?merchantSlug=ogabassey'
      ),
      {
        resolveAlias: async () => null,
        rootDomain: 'usebaci.com',
        rpcClient: client,
      }
    );
    expect(result).toEqual({ ok: false, error: 'merchant_unresolved' });
  });

  it('resolves a dedicated storefront host without proxy headers', async () => {
    const client = rpcClientReturning([
      merchantRow({ custom_domain: 'ogabassey.com' }),
    ]);
    const result = await resolveCartMerchant(
      new Request('https://ogabassey.com/api/storefront/cart'),
      {
        resolveAlias: async () => null,
        rootDomain: 'usebaci.com',
        rpcClient: client,
      }
    );
    expect(result.ok).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      {
        p_identifier: 'ogabassey.com',
      }
    );
  });

  it('uses the merchantSlug hint on api.<rootDomain> instead of resolving "api"', async () => {
    const rpc = vi.fn(async () => ({ data: [merchantRow()], error: null }));
    const request = new Request(
      'https://api.usebaci.com/api/storefront/cart/bootstrap?merchantSlug=ogabassey'
    );

    const result = await resolveCartMerchant(request, {
      loadMerchantFeatures: async () => ({
        premium_features: ['shared_cart'],
      }),
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: { rpc },
    });

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      expect.objectContaining({ p_identifier: 'ogabassey' })
    );
  });

  it('resolves UUID preview origins via resolve_storefront_cart_preview_merchant without a query/body slug and keeps unpublished slugs unavailable', async () => {
    const rpc = vi.fn(async (fn: string, args: { p_identifier: string }) => ({
      data:
        fn === 'resolve_storefront_cart_preview_merchant' &&
        args.p_identifier === MERCHANT_ID
          ? [merchantRow()]
          : [],
      error: null,
    }));

    const previewResult = await resolveCartMerchant(
      new Request('https://api.usebaci.com/api/storefront/cart/commands', {
        headers: {
          host: 'api.usebaci.com',
          origin:
            'https://p-11111111111141118111111111111111-build9.baci-preview.com',
        },
      }),
      {
        loadMerchantFeatures: async () => ({
          premium_features: ['edge_anonymous_cart'],
        }),
        resolveAlias: async () => null,
        rootDomain: 'usebaci.com',
        rpcClient: { rpc },
      }
    );

    expect(previewResult).toMatchObject({
      merchant: { id: MERCHANT_ID, slug: 'ogabassey' },
      ok: true,
    });
    expect(rpc).toHaveBeenCalledWith(
      'resolve_storefront_cart_preview_merchant',
      { p_identifier: MERCHANT_ID }
    );

    const rawUuidQuery = await resolveCartMerchant(
      new Request(
        `https://api.usebaci.com/api/storefront/cart?merchantSlug=${MERCHANT_ID}`,
        { headers: { host: 'api.usebaci.com' } }
      ),
      {
        resolveAlias: async () => null,
        rootDomain: 'usebaci.com',
        rpcClient: { rpc },
      }
    );
    expect(rawUuidQuery).toEqual({ error: 'merchant_unresolved', ok: false });

    const unpublishedPreview = await resolveCartMerchant(
      new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.baci-preview.com',
        },
      }),
      {
        resolveAlias: async () => null,
        rootDomain: 'usebaci.com',
        rpcClient: rpcClientReturning([merchantRow({ is_published: false })]),
      }
    );
    expect(unpublishedPreview).toEqual({
      error: 'merchant_unavailable',
      ok: false,
    });
  });

  it('uses the validated merchant hint on the staging API hosts', async () => {
    for (const stagingHost of [
      'api-staging.usebaci.com',
      'api-staging.ogabassey.com',
    ]) {
      const client = {
        rpc: vi.fn(async (_name: string, args: { p_identifier: string }) => ({
          data: args.p_identifier === 'ogabassey' ? [merchantRow()] : [],
          error: null,
        })),
      };
      const result = await resolveCartMerchant(
        new Request(
          `https://${stagingHost}/api/storefront/cart?merchantSlug=ogabassey`
        ),
        {
          rootDomain: 'usebaci.com',
          resolveAlias: async () => null,
          rpcClient: client,
        }
      );
      expect(result).toMatchObject({
        ok: true,
        merchant: { id: MERCHANT_ID },
      });
      expect(client.rpc).toHaveBeenCalledTimes(1);
      expect(client.rpc).toHaveBeenCalledWith(
        'resolve_storefront_auth_merchant',
        {
          p_identifier: 'ogabassey',
        }
      );
    }
  });

  it.each([
    ['http://localhost:43178', 'http://localhost:43178/ogabassey', true],
    ['https://usebaci.com:8443', 'https://usebaci.com:8443/ogabassey', true],
    ['http://localhost:43178', 'http://localhost:43179/ogabassey', false],
    ['http://localhost:43178', 'http://evil.invalid:43178/ogabassey', false],
    ['http://localhost:43178', 'http://localhost:43178/another-store', false],
  ] as const)('preserves the exact host and port for production path hints: %s from %s', async (origin, referer, allowed) => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const url = new URL(origin);
      const client = rpcClientReturning([merchantRow()]);
      const result = await resolveCartMerchant(
        new Request(`${origin}/api/storefront/cart?merchantSlug=ogabassey`, {
          headers: { host: url.host, referer },
        }),
        {
          rootDomain: url.hostname,
          resolveAlias: async () => null,
          rpcClient: client,
        }
      );
      expect(result.ok).toBe(allowed);
      expect(client.rpc).toHaveBeenCalledTimes(allowed ? 1 : 0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
