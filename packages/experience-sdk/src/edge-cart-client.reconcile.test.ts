import { describe, expect, it, vi } from 'vitest';
import { createEdgeCartClient } from './edge-cart-client';
import { normalizeEdgeApiOrigin } from './edge-cart-http';
import {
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
const CART_ID = '33333333-3333-4333-8333-333333333333';
const HANDOFF_ID = '44444444-4444-4444-8444-444444444444';

describe('createEdgeCartClient resilience, reconcile, and checkout retry', () => {
  it('restricts normalizeEdgeApiOrigin to https: or http://localhost', () => {
    expect(normalizeEdgeApiOrigin('https://api.usebaci.com')).toBe(
      'https://api.usebaci.com'
    );
    expect(normalizeEdgeApiOrigin('http://localhost:3000')).toBe(
      'http://localhost:3000'
    );
    expect(() => normalizeEdgeApiOrigin('ftp://localhost')).toThrow();
    expect(() => normalizeEdgeApiOrigin('http://api.usebaci.com')).toThrow();
  });

  it('replays an indeterminate initial cart create on reconcile(operationId) and returns indeterminate when unverifiable', async () => {
    const storage = createMapStorage();
    const seenOperationIds: string[] = [];
    let createAttempt = 0;

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/storefront/cart/bootstrap')) {
          return new Response(
            JSON.stringify({ proof: 'cp1.bootstrap.reconcile' }),
            { status: 201 }
          );
        }
        if (url.includes('/api/storefront/cart?merchantSlug=ogabassey')) {
          createAttempt += 1;
          const body = JSON.parse(String(init?.body)) as {
            operationId: string;
          };
          seenOperationIds.push(body.operationId);
          if (createAttempt === 1) {
            return new Response('Gateway Timeout', { status: 504 });
          }
          return new Response(
            JSON.stringify({
              proof: 'cp1.session.reconciled',
              cart: {
                cartId: CART_ID,
                version: 1,
                currency: 'NGN',
                totalMinor: 25000000,
                lines: [
                  {
                    id: 'line-1',
                    item: { productId: PRODUCT_ID },
                    quantity: 1,
                    unitPriceMinor: 25000000,
                  },
                ],
              },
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
    });

    // Unverifiable operationId before any session or pending create must stay indeterminate.
    const unknownOp = await client.reconcile('unknown-op-id');
    expect(unknownOp).toEqual({
      status: 'indeterminate',
      operationId: 'unknown-op-id',
    });

    const firstAdd = await client.add({ productId: PRODUCT_ID, quantity: 1 });
    expect(firstAdd.status).toBe('indeterminate');
    if (firstAdd.status !== 'indeterminate') return;

    const reconciled = await client.reconcile(firstAdd.operationId);
    expect(reconciled).toEqual({
      status: 'ok',
      value: {
        version: 1,
        currency: 'NGN',
        total: 250000,
        lines: [
          {
            lineId: 'line-1',
            productId: PRODUCT_ID,
            quantity: 1,
            price: 250000,
          },
        ],
      },
    });
    // Both POST /api/storefront/cart calls used the exact same idempotency operationId!
    expect(seenOperationIds).toEqual([
      firstAdd.operationId,
      firstAdd.operationId,
    ]);
  });

  it('retains pending handoff and session when navigate throws once, then completes on retry without issuing a second handoff POST', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.checkout',
        scope: 'session',
        cartId: CART_ID,
        version: 1,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    let handoffPosts = 0;
    const fetchMock = vi.fn(async () => {
      handoffPosts += 1;
      return new Response(
        JSON.stringify({
          continueUrl: `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
          handoffId: HANDOFF_ID,
          expiresAt: '2099-01-01T00:05:00Z',
        }),
        { status: 201 }
      );
    });

    const navigated: string[] = [];
    let shouldThrow = true;
    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      navigate: (url) => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error('Popup or navigation blocked');
        }
        navigated.push(url);
      },
    });

    const firstTry = await client.openCheckout();
    expect(firstTry).toEqual({
      status: 'error',
      code: 'UNSUPPORTED_BROWSER_API',
      message: 'Checkout navigation failed; retry checkout to continue',
    });
    // Session must remain intact until navigation succeeds.
    expect(readEdgeCartSession('ogabassey', Date.now(), storage)?.token).toBe(
      'cp1.session.checkout'
    );

    const secondTry = await client.openCheckout();
    expect(secondTry).toEqual({
      status: 'ok',
      value: {
        presented: true,
        continueUrl: `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
        handoffId: HANDOFF_ID,
      },
    });
    expect(handoffPosts).toBe(1);
    expect(navigated).toEqual([
      `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
    ]);
    expect(readEdgeCartSession('ogabassey', Date.now(), storage)).toBeNull();
  });

  it('does not clobber a valid stored session when a server response returns a malformed cart payload or truncated 200 body', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.good.session',
        scope: 'session',
        cartId: CART_ID,
        version: 2,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    let call = 0;
    const fetchMock = vi.fn(async () => {
      call += 1;
      if (call === 1) {
        return new Response('{corrupt-json', { status: 200 });
      }
      return new Response(
        JSON.stringify({
          proof: 'not-a-cp1-token',
          cart: {
            cartId: CART_ID,
            version: 3,
            currency: 'NGN',
            totalMinor: 1000,
            lines: [{ id: 'bad-line-without-item' }],
          },
        }),
        { status: 200 }
      );
    });

    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const r1 = await client.readPublic();
    expect(r1.status).toBe('error');
    const r2 = await client.readPublic();
    expect(r2.status).toBe('error');
    expect(readEdgeCartSession('ogabassey', Date.now(), storage)?.token).toBe(
      'cp1.good.session'
    );
  });
});
