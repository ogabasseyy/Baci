import { NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { handleCartCorsPreflight } from './edge-cart-cors';
import { finalizeCartCorsResponse } from './finalize-cart-cors-response';
import { resolvePreResolutionQuotaCorsOrigin } from './pre-resolution-quota-cors-origin';
import { resolveVerifiedCartCorsOrigin } from './verify-cart-cors-origin';
import { warmCartCorsCustomDomains } from './warm-cart-cors-custom-domains';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

function makeDeps(
  features: string[] = ['edge_anonymous_cart'],
  isPublished = true
) {
  return {
    environment: 'production',
    loadMerchantFeatures: vi.fn(async () => ({ premium_features: features })),
    resolveAlias: vi.fn(async () => null),
    rpcClient: {
      rpc: vi.fn(async (fn: string, args: { p_identifier: string }) => {
        if (
          (fn === 'resolve_storefront_auth_merchant' &&
            (args.p_identifier === 'ogabassey' ||
              args.p_identifier === 'ogabassey.com')) ||
          (fn === 'resolve_storefront_cart_preview_merchant' &&
            args.p_identifier === MERCHANT_ID &&
            isPublished)
        ) {
          return {
            data: [
              {
                business_name: 'Oga Store',
                custom_domain: 'ogabassey.com',
                id: MERCHANT_ID,
                is_published: isPublished,
                slug: 'ogabassey',
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      }),
    },
  };
}

describe('handleCartCorsPreflight', () => {
  it('approves enrolled mybaci.store, UUID preview, and probe-header preflights on api.usebaci.com without credentials', async () => {
    const response = await handleCartCorsPreflight(
      new Request('https://api.usebaci.com/api/storefront/cart', {
        headers: {
          'access-control-request-headers':
            'authorization, content-type, x-baci-cart-probe, x-baci-client-credential',
          'access-control-request-method': 'GET',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
        method: 'OPTIONS',
      }),
      ['GET', 'POST'],
      makeDeps(['edge_anonymous_cart'])
    );

    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
      'X-Baci-Cart-Probe'
    );
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
      'X-Baci-Client-Credential'
    );
    expect(response.headers.get('Vary')).toContain('Origin');

    const uuidPreview = await handleCartCorsPreflight(
      new Request(
        `https://api.usebaci.com/api/storefront/cart?merchantSlug=${MERCHANT_ID}`,
        {
          headers: {
            'access-control-request-headers':
              'authorization, x-baci-cart-probe',
            'access-control-request-method': 'GET',
            host: 'api.usebaci.com',
            origin:
              'https://p-11111111111141118111111111111111-build7.baci-preview.com',
          },
          method: 'OPTIONS',
        }
      ),
      ['GET', 'POST'],
      makeDeps(['edge_anonymous_cart'])
    );
    expect(uuidPreview.status).toBe(204);
  });

  it('rejects unpublished preview origins and cross-tenant query hints on preflight', async () => {
    const unpublishedPreview = await handleCartCorsPreflight(
      new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          'access-control-request-method': 'POST',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.baci-preview.com',
        },
        method: 'OPTIONS',
      }),
      ['POST'],
      makeDeps(['edge_anonymous_cart'], false)
    );
    expect(unpublishedPreview.status).toBe(403);

    const mismatchedQueryHint = await handleCartCorsPreflight(
      new Request(
        'https://api.usebaci.com/api/storefront/cart?merchantSlug=other-store',
        {
          headers: {
            'access-control-request-method': 'GET',
            host: 'api.usebaci.com',
            origin: 'https://www.ogabassey.com',
          },
          method: 'OPTIONS',
        }
      ),
      ['GET', 'POST'],
      makeDeps(['edge_anonymous_cart'])
    );
    expect(mismatchedQueryHint.status).toBe(403);
  });

  it('rejects preflight when merchant lacks cart enrollment, uses unexpected headers, or targets browsable *.usebaci.com host', async () => {
    const unenrolled = await handleCartCorsPreflight(
      new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          'access-control-request-method': 'POST',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
        method: 'OPTIONS',
      }),
      ['POST'],
      makeDeps([])
    );
    expect(unenrolled.status).toBe(403);
    expect(unenrolled.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const badHeader = await handleCartCorsPreflight(
      new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          'access-control-request-headers': 'x-csrf-token, x-evil',
          'access-control-request-method': 'POST',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
        method: 'OPTIONS',
      }),
      ['POST'],
      makeDeps()
    );
    expect(badHeader.status).toBe(403);

    const wrongHost = await handleCartCorsPreflight(
      new Request(
        'https://ogabassey.usebaci.com/api/storefront/cart/bootstrap',
        {
          headers: {
            'access-control-request-method': 'POST',
            host: 'ogabassey.usebaci.com',
            origin: 'https://ogabassey.mybaci.store',
          },
          method: 'OPTIONS',
        }
      ),
      ['POST'],
      makeDeps()
    );
    expect(wrongHost.status).toBe(403);
  });
});

describe('resolveVerifiedCartCorsOrigin & finalizeCartCorsResponse', () => {
  it('strips Set-Cookie, resolves retired mybaci.store origin aliases independently of canonical merchantSlug, and attaches Access-Control-Allow-Origin only for verified cross-origin responses', async () => {
    const merchant = {
      customDomain: 'ogabassey.com',
      id: MERCHANT_ID,
      slug: 'ogabassey',
    };
    const verified = await resolveVerifiedCartCorsOrigin(
      new Request('https://api.usebaci.com/api/storefront/cart', {
        headers: {
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
      }),
      merchant,
      { environment: 'production' }
    );
    expect(verified).toEqual({
      allowed: true,
      crossOrigin: 'https://ogabassey.mybaci.store',
    });

    const retiredAliasOrigin = await resolveVerifiedCartCorsOrigin(
      new Request(
        'https://api.usebaci.com/api/storefront/cart/bootstrap?merchantSlug=ogabassey',
        {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://legacy-oga.mybaci.store',
          },
        }
      ),
      merchant,
      {
        environment: 'production',
        resolveAlias: async (slug) =>
          slug === 'legacy-oga' ? 'ogabassey' : null,
      }
    );
    expect(retiredAliasOrigin).toEqual({
      allowed: true,
      crossOrigin: 'https://legacy-oga.mybaci.store',
    });

    const mismatched = await resolveVerifiedCartCorsOrigin(
      new Request('https://api.usebaci.com/api/storefront/cart', {
        headers: {
          host: 'api.usebaci.com',
          origin: 'https://intruder.mybaci.store',
        },
      }),
      merchant,
      {
        environment: 'production',
        resolveAlias: async () => null,
      }
    );
    expect(mismatched).toEqual({ allowed: false });

    const response = NextResponse.json({ ok: true });
    response.cookies.set('baci-cart-1', 'secret', { httpOnly: true });
    finalizeCartCorsResponse(response, 'https://ogabassey.mybaci.store');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('Vary')).toContain('Origin');
  });

  it('warms verified custom domains during OPTIONS preflight so immediate pre-resolution rejections carry Access-Control-Allow-Origin', async () => {
    warmCartCorsCustomDomains.clear();
    const preflight = await handleCartCorsPreflight(
      new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          'access-control-request-headers':
            'content-type, x-baci-client-credential',
          'access-control-request-method': 'POST',
          host: 'api.usebaci.com',
          origin: 'https://www.ogabassey.com',
        },
        method: 'OPTIONS',
      }),
      ['POST'],
      makeDeps(['edge_anonymous_cart'])
    );
    expect(preflight.status).toBe(204);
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
    warmCartCorsCustomDomains.clear();
  });
});
