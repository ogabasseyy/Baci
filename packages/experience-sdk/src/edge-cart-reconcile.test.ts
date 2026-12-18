import { describe, expect, it, vi } from 'vitest';
import { createEdgeCartClient } from './edge-cart-client';
import {
  isIndeterminateMutationFailure,
  type PendingCartMutation,
  reconcilePendingCartMutation,
} from './edge-cart-reconcile';
import { type StorageLike, writeEdgeCartSession } from './edge-cart-storage';

function createMapStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('reconcilePendingCartMutation', () => {
  it('refuses to replay a pending session command when another tab replaced the cart', async () => {
    const replayCommand = vi.fn();
    const clearPending = vi.fn();
    const pending: PendingCartMutation = {
      kind: 'command',
      operationId: 'op-1',
      cartId: 'cart-original',
      sessionToken: 'cp1.session.original',
      expectedVersion: 2,
      command: { type: 'remove', lineId: 'line-1' },
    };

    const res = await reconcilePendingCartMutation({
      operationId: 'op-1',
      pending,
      stored: {
        token: 'cp1.session.replacement',
        scope: 'session',
        cartId: 'cart-replacement',
        version: 2,
        currency: 'NGN',
        expiresAt: 9_999_999_999_999,
        updatedAt: 1_700_000_000_000,
      },
      clearPending,
      replayCreate: vi.fn(),
      replayCommand,
    });

    expect(res).toEqual({
      status: 'error',
      code: 'SNAPSHOT_STALE',
      message: 'Originating cart session was replaced',
    });
    expect(clearPending).toHaveBeenCalledTimes(1);
    expect(replayCommand).not.toHaveBeenCalled();
  });

  it('refuses to replay a pending create when bootstrap token was replaced or promoted in another tab', async () => {
    const replayCreate = vi.fn();
    const clearPending = vi.fn();
    const pending: PendingCartMutation = {
      kind: 'create',
      operationId: 'op-create-1',
      bootstrapToken: 'cp1.boot.1',
      input: { productId: 'prod-1', quantity: 1 },
    };

    const res = await reconcilePendingCartMutation({
      operationId: 'op-create-1',
      pending,
      stored: {
        token: 'cp1.session.other-tab',
        scope: 'session',
        cartId: 'cart-other-tab',
        version: 1,
        currency: 'NGN',
        expiresAt: 9_999_999_999_999,
        updatedAt: 1_700_000_000_000,
      },
      clearPending,
      replayCreate,
      replayCommand: vi.fn(),
    });

    expect(res).toEqual({
      status: 'error',
      code: 'SNAPSHOT_STALE',
      message: 'Originating bootstrap session was replaced',
    });
    expect(clearPending).toHaveBeenCalledTimes(1);
    expect(replayCreate).not.toHaveBeenCalled();
  });

  it('treats truncated/invalid 2xx mutation responses and malformed 2xx payloads as indeterminate so operationId reconciles cleanly', async () => {
    expect(
      isIndeterminateMutationFailure({
        ok: false,
        timedOut: false,
        status: 201,
        data: {},
      })
    ).toBe(true);

    const storage = createMapStorage();
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.trunc',
        scope: 'session',
        cartId: '33333333-3333-4333-8333-333333333333',
        version: 1,
        currency: 'NGN',
      },
      Date.now(),
      storage
    );

    const seenOpIds: string[] = [];
    let attempt = 0;
    const client = createEdgeCartClient({
      merchantSlug: 'ogabassey',
      storage,
      fetchImpl: vi.fn(async (_input, init) => {
        attempt += 1;
        seenOpIds.push(
          (JSON.parse(String(init?.body)) as { operationId: string })
            .operationId
        );
        if (attempt === 1) {
          return new Response('{truncated-200', { status: 200 });
        }
        if (attempt === 2) {
          return new Response(JSON.stringify({ cart: { bad: true } }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            proof: 'cp1.session.trunc-v2',
            cart: {
              cartId: '33333333-3333-4333-8333-333333333333',
              version: 2,
              currency: 'NGN',
              totalMinor: 100000,
              lines: [
                {
                  id: 'line-1',
                  item: {
                    productId: '11111111-1111-4111-8111-111111111111',
                  },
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

    const first = await client.add({
      productId: '11111111-1111-4111-8111-111111111111',
      quantity: 1,
    });
    expect(first.status).toBe('indeterminate');
    if (first.status !== 'indeterminate') return;

    const second = await client.reconcile(first.operationId);
    expect(second).toEqual({
      status: 'indeterminate',
      operationId: first.operationId,
    });

    const third = await client.reconcile(first.operationId);
    expect(third.status).toBe('ok');
    expect(seenOpIds).toEqual([
      first.operationId,
      first.operationId,
      first.operationId,
    ]);
  });
});
