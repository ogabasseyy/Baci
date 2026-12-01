import { describe, expect, it, vi } from 'vitest';
import { createEdgeCartClient } from './edge-cart-client';
import { type StorageLike, writeEdgeCartSession } from './edge-cart-storage';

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

describe('createEdgeCartClient session command reconciliation & handoff expiry', () => {
  it('replays an indeterminate session command with its original operationId + expectedVersion and rejects past handoff expiry', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.v2',
        scope: 'session',
        cartId: CART_ID,
        version: 2,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    const seenCommands: Array<{
      operationId: string;
      expectedVersion: number;
    }> = [];
    let cmdCall = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/storefront/cart/commands')) {
          cmdCall += 1;
          const body = JSON.parse(String(init?.body)) as {
            operationId: string;
            expectedVersion: number;
          };
          seenCommands.push({
            operationId: body.operationId,
            expectedVersion: body.expectedVersion,
          });
          if (cmdCall === 1) return new Response('Timeout', { status: 504 });
          return new Response(
            JSON.stringify({
              proof: 'cp1.session.v3',
              cart: {
                cartId: CART_ID,
                version: 3,
                currency: 'NGN',
                totalMinor: 50000000,
                lines: [
                  {
                    id: 'line-1',
                    item: { productId: PRODUCT_ID },
                    quantity: 2,
                    unitPriceMinor: 25000000,
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            continueUrl: `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
            handoffId: HANDOFF_ID,
            expiresAt: '2000-01-01T00:00:00Z',
          }),
          { status: 201 }
        );
      }
    );

    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      navigate: () => {
        throw new Error('Should not navigate on past expiresAt');
      },
    });

    const mut = await client.setQuantity('line-1', 2);
    expect(mut.status).toBe('indeterminate');
    if (mut.status !== 'indeterminate') return;

    const rec = await client.reconcile(mut.operationId);
    expect(rec.status).toBe('ok');
    expect(seenCommands).toEqual([
      { operationId: mut.operationId, expectedVersion: 2 },
      { operationId: mut.operationId, expectedVersion: 2 },
    ]);

    const expiredHandoff = await client.openCheckout();
    expect(expiredHandoff).toEqual({
      status: 'error',
      code: 'SNAPSHOT_STALE',
      message: 'Checkout handoff token already expired',
    });
  });

  it('reuses the original operationId across bootstrap/session expiry retries during cart creation', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.expired.bootstrap',
        scope: 'bootstrap',
        cartId: null,
        version: 0,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    const createOperationIds: string[] = [];
    let postCall = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/storefront/cart/bootstrap')) {
          return new Response(
            JSON.stringify({ proof: 'cp1.fresh.bootstrap' }),
            {
              status: 201,
            }
          );
        }
        postCall += 1;
        const body = JSON.parse(String(init?.body)) as { operationId: string };
        createOperationIds.push(body.operationId);
        if (postCall === 1) {
          return new Response(JSON.stringify({ code: 'expired' }), {
            status: 401,
          });
        }
        return new Response(
          JSON.stringify({
            proof: 'cp1.fresh.session',
            cart: {
              cartId: CART_ID,
              version: 1,
              currency: 'NGN',
              totalMinor: 100000,
              lines: [
                {
                  id: 'line-1',
                  item: { productId: PRODUCT_ID },
                  quantity: 1,
                  unitPriceMinor: 100000,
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
    expect(createOperationIds).toHaveLength(2);
    expect(createOperationIds[0]).toBe(createOperationIds[1]);
  });

  it('returns conflict only for version_conflict and maps other 409 codes (idempotency_conflict, cart_locked) to definitive errors', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.409',
        scope: 'session',
        cartId: CART_ID,
        version: 4,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    const codes = ['idempotency_conflict', 'cart_locked', 'version_conflict'];
    let i = 0;
    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: vi.fn(async () => {
        const code = codes[i] ?? 'version_conflict';
        i += 1;
        return new Response(JSON.stringify({ code }), { status: 409 });
      }) as unknown as typeof fetch,
    });

    expect(await client.remove('line-1')).toEqual({
      status: 'error',
      code: 'IDEMPOTENCY_CONFLICT',
      message: 'Cart command rejected',
    });
    expect(await client.remove('line-1')).toEqual({
      status: 'error',
      code: 'SNAPSHOT_STALE',
      message: 'Cart command rejected',
    });
    expect(await client.remove('line-1')).toEqual({
      status: 'conflict',
      currentVersion: 5,
    });
  });

  it('fences queued subsequent writes while an earlier mutation is indeterminate so its pending record is preserved', async () => {
    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.fence',
        scope: 'session',
        cartId: CART_ID,
        version: 1,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    let commandRequests = 0;
    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: vi.fn(async () => {
        commandRequests += 1;
        if (commandRequests === 1) {
          return new Response('Gateway Timeout', { status: 504 });
        }
        return new Response(
          JSON.stringify({
            proof: 'cp1.session.fence-v2',
            cart: {
              cartId: CART_ID,
              version: 2,
              currency: 'NGN',
              totalMinor: 100000,
              lines: [
                {
                  id: 'line-1',
                  item: { productId: PRODUCT_ID },
                  quantity: 1,
                  unitPriceMinor: 100000,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }) as unknown as typeof fetch,
    });

    const [first, second] = await Promise.all([
      client.add({ productId: PRODUCT_ID, quantity: 1 }),
      client.add({
        productId: '99999999-9999-4999-8999-999999999999',
        quantity: 1,
      }),
    ]);

    expect(first.status).toBe('indeterminate');
    if (first.status !== 'indeterminate') return;
    // Second queued write was fenced and returned the unresolved first operationId without sending a second HTTP request!
    expect(second).toEqual({
      status: 'indeterminate',
      operationId: first.operationId,
    });
    expect(commandRequests).toBe(1);

    const reconciled = await client.reconcile(first.operationId);
    expect(reconciled.status).toBe('ok');
    expect(commandRequests).toBe(2);
  });
});
