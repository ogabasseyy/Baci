import { NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import {
  finalizeCartCorsResponse,
  handleCartCorsPreflight,
  resolveVerifiedCartCorsOrigin,
} from './edge-cart-cors';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

function makeDeps(features: string[] = ['edge_anonymous_cart']) {
  return {
    environment: 'production',
    loadMerchantFeatures: vi.fn(async () => ({ premium_features: features })),
    resolveAlias: vi.fn(async () => null),
    rpcClient: {
      rpc: vi.fn(async (_fn: string, args: { p_identifier: string }) => {
        if (
          args.p_identifier === 'ogabassey' ||
          args.p_identifier === 'ogabassey.com'
        ) {
          return {
            data: [
              {
                business_name: 'Oga Store',
                custom_domain: 'ogabassey.com',
                id: MERCHANT_ID,
                is_published: true,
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
  it('approves enrolled mybaci.store and custom-domain preflights on api.usebaci.com without credentials', async () => {
    const response = await handleCartCorsPreflight(
      new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          'access-control-request-headers':
            'authorization, content-type, x-baci-client-credential',
          'access-control-request-method': 'POST',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
        method: 'OPTIONS',
      }),
      ['POST'],
      makeDeps(['edge_anonymous_cart'])
    );

    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
      'X-Baci-Client-Credential'
    );
    expect(response.headers.get('Vary')).toContain('Origin');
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
  it('strips Set-Cookie and attaches Access-Control-Allow-Origin only for verified cross-origin responses', () => {
    const merchant = {
      customDomain: 'ogabassey.com',
      id: MERCHANT_ID,
      slug: 'ogabassey',
    };
    const verified = resolveVerifiedCartCorsOrigin(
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

    const mismatched = resolveVerifiedCartCorsOrigin(
      new Request('https://api.usebaci.com/api/storefront/cart', {
        headers: {
          host: 'api.usebaci.com',
          origin: 'https://intruder.mybaci.store',
        },
      }),
      merchant,
      { environment: 'production' }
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
});
