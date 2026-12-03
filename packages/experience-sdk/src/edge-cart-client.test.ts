import { describe, expect, it, vi } from 'vitest';
import { createEdgeCartClient } from './edge-cart-client';
import {
  EDGE_CART_CREDENTIAL_HEADER,
  readEdgeCartSession,
  type StorageLike,
  writeEdgeCartSession,
} from './edge-cart-storage';

function createMapStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const CART_ID = '33333333-3333-4333-8333-333333333333';
const HANDOFF_ID = '44444444-4444-4444-8444-444444444444';

describe('createEdgeCartClient', () => {
  it('bootstraps cookielessly, creates a cart with variant + quantity, hands off to https://<slug>.usebaci.com/cart#handoff, and rotates local session', async () => {
    const storage = createMapStorage();
    const navigated: string[] = [];
    const calls: Array<{ url: string; init: RequestInit }> = [];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init: init ?? {} });
        expect(init?.credentials).toBe('omit');
        const headers = new Headers(init?.headers);
        expect(headers.get(EDGE_CART_CREDENTIAL_HEADER)).toMatch(
          /^[0-9a-f-]{36}$/
        );

        if (url.endsWith('/api/storefront/cart/bootstrap')) {
          expect(headers.get('authorization')).toBeNull();
          return new Response(
            JSON.stringify({
              proof: 'cp1.bootstrap.token',
              expiresAt: '2099-01-01T00:15:00Z',
            }),
            { status: 201 }
          );
        }
        if (
          url.includes('/api/storefront/cart?merchantSlug=ogabassey') &&
          init?.method === 'POST'
        ) {
          expect(headers.get('authorization')).toBe(
            'Bearer cp1.bootstrap.token'
          );
          return new Response(
            JSON.stringify({
              proof: 'cp1.session.v1',
              cart: {
                cartId: CART_ID,
                version: 1,
                currency: 'NGN',
                totalMinor: 370000000,
                expiresAt: '2099-01-08T00:00:00Z',
                lines: [
                  {
                    id: 'line-1',
                    item: { productId: PRODUCT_ID, variantId: VARIANT_ID },
                    quantity: 2,
                    unitPriceMinor: 185000000,
                  },
                ],
              },
            }),
            { status: 201 }
          );
        }
        if (
          url.includes('/api/storefront/cart/handoff?merchantSlug=ogabassey')
        ) {
          expect(headers.get('authorization')).toBe('Bearer cp1.session.v1');
          return new Response(
            JSON.stringify({
              continueUrl: `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
              handoffId: HANDOFF_ID,
              expiresAt: '2099-01-01T00:05:00Z',
              replayed: false,
            }),
            { status: 201 }
          );
        }
        return new Response('{}', { status: 500 });
      }
    );

    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      navigate: (url) => navigated.push(url),
    });

    const added = await client.add({
      productId: PRODUCT_ID,
      variantId: VARIANT_ID,
      quantity: 2,
    });
    expect(added).toEqual({
      status: 'ok',
      value: {
        version: 1,
        currency: 'NGN',
        total: 3700000,
        lines: [
          {
            lineId: 'line-1',
            productId: PRODUCT_ID,
            variantId: VARIANT_ID,
            quantity: 2,
            price: 1850000,
          },
        ],
      },
    });

    const handoff = await client.openCheckout();
    expect(handoff).toEqual({
      status: 'ok',
      value: {
        presented: true,
        continueUrl: `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
        handoffId: HANDOFF_ID,
      },
    });
    expect(navigated).toEqual([
      `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
    ]);
    // Local session is retired after single-use handoff issuance.
    expect(readEdgeCartSession('ogabassey', Date.now(), storage)).toBeNull();
    expect(calls).toHaveLength(3);
  });

  it('auto-rebootstraps transparently when Safari ITP or server expiry invalidates a stored session', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.dead.session',
        scope: 'session',
        cartId: CART_ID,
        version: 3,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    const sequence: string[] = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        sequence.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        if (url.includes('/api/storefront/cart/commands')) {
          return new Response(JSON.stringify({ code: 'expired' }), {
            status: 401,
          });
        }
        if (url.endsWith('/api/storefront/cart/bootstrap')) {
          return new Response(
            JSON.stringify({ proof: 'cp1.fresh.bootstrap' }),
            { status: 201 }
          );
        }
        return new Response(
          JSON.stringify({
            proof: 'cp1.fresh.session',
            cart: {
              cartId: CART_ID,
              version: 1,
              currency: 'NGN',
              totalMinor: 50000000,
              lines: [
                {
                  id: 'line-fresh',
                  item: { productId: PRODUCT_ID },
                  quantity: 1,
                  unitPriceMinor: 50000000,
                },
              ],
            },
          }),
          { status: 201 }
        );
      }
    );

    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const res = await client.add({ productId: PRODUCT_ID, quantity: 1 });
    expect(res.status).toBe('ok');
    expect(sequence).toEqual([
      'POST /api/storefront/cart/commands',
      'POST /api/storefront/cart/bootstrap',
      'POST /api/storefront/cart',
    ]);
    expect(readEdgeCartSession('ogabassey', Date.now(), storage)?.token).toBe(
      'cp1.fresh.session'
    );
  });

  it('preserves a live cart session when a 404 command response still carries a live cart snapshot', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.live.session',
        scope: 'session',
        cartId: CART_ID,
        version: 2,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: 'not_found',
            cart: {
              cartId: CART_ID,
              version: 2,
              currency: 'NGN',
              totalMinor: 50000000,
              lines: [
                {
                  id: 'remaining-line',
                  item: { productId: PRODUCT_ID },
                  quantity: 1,
                  unitPriceMinor: 50000000,
                },
              ],
            },
          }),
          { status: 404 }
        )
    );

    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const res = await client.remove('missing-line-id');
    expect(res).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      message: 'Cart command rejected',
    });
    expect(readEdgeCartSession('ogabassey', Date.now(), storage)?.token).toBe(
      'cp1.live.session'
    );
  });

  it('invokes default globalThis.fetch with globalThis receiver to prevent browser WebIDL Illegal invocation', async () => {
    const storage = createMapStorage();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async function (this: unknown) {
      if (this !== globalThis) {
        throw new TypeError(
          "Failed to execute 'fetch' on 'Window': Illegal invocation"
        );
      }
      return new Response(JSON.stringify({ proof: 'cp1.webidl.boot' }), {
        status: 201,
      });
    } as typeof fetch;
    try {
      const client = createEdgeCartClient({
        merchantSlug: 'ogabassey',
        storage,
      });
      await client.add({ productId: PRODUCT_ID, quantity: 1 });
      expect(readEdgeCartSession('ogabassey', Date.now(), storage)?.token).toBe(
        'cp1.webidl.boot'
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
