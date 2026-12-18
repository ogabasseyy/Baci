import { describe, expect, it, vi } from 'vitest';
import { probeStorefrontRouting } from '@/lib/domain-saas-routing-probe';

describe('probeStorefrontRouting', () => {
  it('succeeds when x-baci-merchant-slug header matches expected merchant slug', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('<html></html>', {
          headers: { 'x-baci-merchant-slug': 'Ogabassey' },
          status: 200,
        })
    );

    const res = await probeStorefrontRouting(
      'shop.example.com',
      'ogabassey',
      fetchImpl
    );
    expect(res).toEqual({ ok: true, status: 200 });
  });

  it('succeeds when HTML meta baci-merchant-slug matches expected merchant slug', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          '<html><head><meta name="baci-merchant-slug" content="ogabassey" /></head></html>',
          { status: 200 }
        )
    );

    const res = await probeStorefrontRouting(
      'shop.example.com',
      'ogabassey',
      fetchImpl
    );
    expect(res).toEqual({ ok: true, status: 200 });
  });

  it('rejects when storefront responds for a different tenant or non-2xx status', async () => {
    const wrongTenantFetch = vi.fn(
      async () =>
        new Response('<html></html>', {
          headers: { 'x-baci-merchant-slug': 'other-merchant' },
          status: 200,
        })
    );
    const wrongTenant = await probeStorefrontRouting(
      'shop.example.com',
      'ogabassey',
      wrongTenantFetch
    );
    expect(wrongTenant.ok).toBe(false);

    const notFoundFetch = vi.fn(async () => new Response('', { status: 404 }));
    const notFound = await probeStorefrontRouting(
      'shop.example.com',
      'ogabassey',
      notFoundFetch
    );
    expect(notFound.ok).toBe(false);
    expect(notFound.status).toBe(404);
  });
});
