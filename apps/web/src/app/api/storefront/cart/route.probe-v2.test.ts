import { describe, expect, it } from 'vitest';
import { CART_PROBE_STATE_HEADER } from '@/lib/cart/probe-protocol';
import { issueCartSessionProof } from '@/lib/cart/session-proof';
import {
  bootstrapProof,
  CART_ID,
  cartCookie,
  GRANT_ID,
  getCart,
  MERCHANT,
  mocks,
  TEST_SECRET,
} from './route.test-support';

describe('GET /api/storefront/cart probe v2', () => {
  it('returns 204 with X-Baci-Cart-State: bootstrap for v2 probe with bootstrap proof', async () => {
    const response = await getCart({
      headers: {
        'x-baci-cart-probe': '2',
        cookie: cartCookie(bootstrapProof()),
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get(CART_PROBE_STATE_HEADER)).toBe('bootstrap');
    expect(await response.text()).toBe('');
    expect(mocks.capturedPrincipal).toBeNull();
  });

  it('preserves 404 not_found for legacy v1 probes holding a bootstrap proof', async () => {
    const response = await getCart({
      headers: {
        'x-baci-cart-probe': '1',
        cookie: cartCookie(bootstrapProof()),
      },
    });

    expect(response.status).toBe(404);
    expect(response.headers.get(CART_PROBE_STATE_HEADER)).toBeNull();
    await expect(response.json()).resolves.toMatchObject({ code: 'not_found' });
  });

  it('returns quiet 204 without bootstrap state header for v2 probes with no proof', async () => {
    const response = await getCart({
      headers: { 'x-baci-cart-probe': '2' },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get(CART_PROBE_STATE_HEADER)).toBeNull();
  });

  it('still rejects invalid and expired proofs on v2 probes', async () => {
    const invalid = await getCart({
      headers: {
        'x-baci-cart-probe': '2',
        cookie: cartCookie('cp1.invalid.invalid'),
      },
    });
    expect(invalid.status).toBe(401);
    expect((await invalid.json()).code).toBe('invalid_proof');

    const expiredProof = issueCartSessionProof(
      {
        cartId: CART_ID,
        grantId: GRANT_ID,
        grantExpiresAt: new Date(Date.now() - 60_000).toISOString(),
        merchantId: MERCHANT.id,
        principalId: 'guest-expired',
        scope: 'session',
      },
      {
        environment: 'test',
        now: new Date(Date.now() - 120_000),
        secret: TEST_SECRET,
      }
    );
    const expired = await getCart({
      headers: {
        'x-baci-cart-probe': '2',
        cookie: cartCookie(expiredProof),
      },
    });
    expect(expired.status).toBe(401);
    expect((await expired.json()).code).toBe('expired_proof');
  });

  it('exposes X-Baci-Cart-State in Access-Control-Expose-Headers on verified cross-origin bootstrap probes', async () => {
    const response = await getCart({
      headers: {
        authorization: `Bearer ${bootstrapProof()}`,
        host: 'api.usebaci.com',
        origin: 'https://ogabassey.mybaci.store',
        'x-baci-cart-probe': '2',
      },
      noMerchantHeader: true,
      url: 'https://api.usebaci.com/api/storefront/cart?merchantSlug=ogabassey',
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain(
      CART_PROBE_STATE_HEADER
    );
    expect(response.headers.get(CART_PROBE_STATE_HEADER)).toBe('bootstrap');
  });
});
