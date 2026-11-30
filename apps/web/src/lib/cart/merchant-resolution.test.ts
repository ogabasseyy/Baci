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

describe('resolveCartMerchant', () => {
  it('fails closed for a merchant without shared-cart enrollment', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: { 'x-merchant-slug': 'ogabassey' },
    });

    const result = await resolveCartMerchant(request, {
      loadMerchantFeatures: async () => ({ premium_features: [] }),
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow()]),
    });

    expect(result).toEqual({ error: 'merchant_unavailable', ok: false });
  });

  it('resolves an enrolled merchant when the feature lookup passes', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: { 'x-merchant-slug': 'ogabassey' },
    });

    const result = await resolveCartMerchant(request, {
      loadMerchantFeatures: async () => ({
        premium_features: ['shared_cart'],
      }),
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow()]),
    });

    expect(result.ok).toBe(true);
  });

  it('fails closed when the enrollment lookup finds no merchant row', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: { 'x-merchant-slug': 'ogabassey' },
    });

    const result = await resolveCartMerchant(request, {
      loadMerchantFeatures: async () => null,
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow()]),
    });

    expect(result).toEqual({ error: 'temporarily_unavailable', ok: false });
  });

  it('trusts a proxy merchant header that matches the request host', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: { 'x-merchant-slug': 'ogabassey' },
    });
    const client = rpcClientReturning([merchantRow()]);

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: client,
    });

    expect(result).toEqual({
      merchant: {
        customDomain: null,
        id: MERCHANT_ID,
        slug: 'ogabassey',
      },
      ok: true,
    });
    expect(client.rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      { p_identifier: 'ogabassey' }
    );
  });

  it('ignores a merchant header that does not match the request host', async () => {
    const request = new Request('https://attacker.usebaci.com/api/x', {
      headers: { 'x-merchant-slug': 'ogabassey' },
    });

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow()]),
    });

    expect(result).toEqual({ error: 'merchant_unresolved', ok: false });
  });

  it('never consults forwarded-host context for merchant resolution', async () => {
    const request = new Request(
      'https://ogabassey.usebaci.com/api/x?merchantSlug=second-store',
      {
        headers: {
          'x-forwarded-host': 'victim.usebaci.com',
          'x-merchant-slug': 'ogabassey',
        },
      }
    );
    const client = rpcClientReturning([merchantRow()]);

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: client,
    });

    expect(result.ok).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      { p_identifier: 'ogabassey' }
    );
  });

  it('trusts a custom-domain header matching the host, including www', async () => {
    for (const host of ['shop.example.com', 'www.shop.example.com']) {
      const request = new Request(`https://${host}/api/x`, {
        headers: { 'x-merchant-domain': 'shop.example.com' },
      });
      const client = rpcClientReturning([
        merchantRow({ custom_domain: 'shop.example.com' }),
      ]);

      const result = await resolveCartMerchant(request, {
        resolveAlias: async () => null,
        rootDomain: 'usebaci.com',
        rpcClient: client,
      });

      expect(result.ok).toBe(true);
      expect(client.rpc).toHaveBeenCalledWith(
        'resolve_storefront_auth_merchant',
        { p_identifier: 'shop.example.com' }
      );
    }
  });

  it('resolves a query hint on hosts without trusted headers', async () => {
    const request = new Request(
      'https://api.usebaci.com/api/storefront/cart?merchant_slug=ogabassey'
    );
    const client = rpcClientReturning([merchantRow()]);

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: client,
    });

    expect(result.ok).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      { p_identifier: 'ogabassey' }
    );
  });

  it('resolves a hint for a path-routed storefront on the apex host', async () => {
    const request = new Request(
      'https://usebaci.com/api/storefront/cart?merchant_slug=ogabassey',
      { headers: { referer: 'https://usebaci.com/ogabassey/products' } }
    );
    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow()]),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.merchant.slug).toBe('ogabassey');
  });

  it('rejects a query hint on the browsable apex host', async () => {
    const request = new Request(
      'https://usebaci.com/api/storefront/cart?merchant_slug=ogabassey'
    );
    const client = rpcClientReturning([merchantRow()]);

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: client,
    });

    expect(result).toEqual({ error: 'merchant_unresolved', ok: false });
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('resolves a body hint when no header or query identifies the store', async () => {
    const request = new Request('https://api.usebaci.com/api/storefront/cart');

    const result = await resolveCartMerchant(request, {
      bodyHint: 'ogabassey',
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow()]),
    });

    expect(result.ok).toBe(true);
  });

  it('prefers trusted headers over a conflicting client hint', async () => {
    const request = new Request(
      'https://ogabassey.usebaci.com/api/x?merchantSlug=second-store',
      { headers: { 'x-merchant-slug': 'ogabassey' } }
    );
    const client = rpcClientReturning([merchantRow()]);

    const result = await resolveCartMerchant(request, {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: client,
    });

    expect(result.ok).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      { p_identifier: 'ogabassey' }
    );
  });

  it('follows retired slugs through the alias table', async () => {
    const request = new Request(
      'https://api.usebaci.com/api/storefront/cart?merchantSlug=old-slug'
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

    expect(client.rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      { p_identifier: 'old-slug' }
    );
    expect(client.rpc).toHaveBeenCalledWith(
      'resolve_storefront_auth_merchant',
      { p_identifier: 'ogabassey' }
    );
    expect(result.ok).toBe(true);
  });

  it('resolves a shopper still on the retired-slug host after a rename', async () => {
    const request = new Request(
      'https://old-slug.usebaci.com/api/storefront/cart'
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
    if (result.ok) expect(result.merchant.slug).toBe('ogabassey');
  });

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

    // A public deployment alias is not a tenant-binding surface: the
    // hint must not govern merchant selection there.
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
  expect(client.rpc).toHaveBeenCalledWith('resolve_storefront_auth_merchant', {
    p_identifier: 'ogabassey.com',
  });
});

describe('resolveCartMerchant on the platform API host', () => {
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
    // The resolver must query the hint slug, never the literal 'api'.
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

    // Without a matching UUID preview origin, raw UUID query hints do not
    // invoke the preview UUID resolver.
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

    // Slug-shaped baci-preview.com origins never unlock unpublished merchants.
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
    expect(result).toMatchObject({ ok: true, merchant: { id: MERCHANT_ID } });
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
