import { describe, expect, it, vi } from 'vitest';
import { createEdgeCheckoutActions } from './edge-cart-checkout';
import type { EdgeCartJsonResponse } from './edge-cart-http';
import {
  readEdgeCartSession,
  type StorageLike,
  writeEdgeCartSession,
} from './edge-cart-storage';

function createMapStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, val) => {
      map.set(key, val);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

const CART_ID = '33333333-3333-4333-8333-333333333333';
const HANDOFF_ID = '44444444-4444-4444-8444-444444444444';

describe('createEdgeCheckoutActions', () => {
  it('reuses the handoff operationId across transient 5xx/timeout failures to recover the committed grant', async () => {
    const storage = createMapStorage();
    const now = 1_700_000_000_000;
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.handoff',
        scope: 'session',
        cartId: CART_ID,
        version: 1,
        currency: 'NGN',
      },
      now,
      storage
    );

    const seenOpIds: string[] = [];
    let attempt = 0;
    const navigated: string[] = [];

    const actions = createEdgeCheckoutActions({
      merchantSlug: 'ogabassey',
      rootDomain: 'usebaci.com',
      nowFn: () => now,
      storage,
      navigateFn: (url) => navigated.push(url),
      readPublicUnlocked: async () => ({
        status: 'ok',
        value: {
          version: 1,
          currency: 'NGN',
          total: 100,
          lines: [{ lineId: 'l1', productId: 'p1', quantity: 1, price: 100 }],
        },
      }),
      requestJson: vi.fn(async (_path, init): Promise<EdgeCartJsonResponse> => {
        attempt += 1;
        const body = init.body as { operationId: string };
        seenOpIds.push(body.operationId);
        if (attempt === 1) {
          return { ok: false, timedOut: true, status: 0, data: {} };
        }
        return {
          ok: true,
          status: 201,
          data: {
            continueUrl: `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
            handoffId: HANDOFF_ID,
            expiresAt: new Date(now + 60_000).toISOString(),
          },
        };
      }),
    });

    const prepared = await actions.prepareCheckoutUnlocked();
    expect(prepared).toEqual({ status: 'ok', value: { ready: true } });

    const first = await actions.openCheckoutUnlocked();
    expect(first.status).toBe('error');
    // Session must remain intact after transient failure.
    expect(readEdgeCartSession('ogabassey', now, storage)?.token).toBe(
      'cp1.session.handoff'
    );

    const second = await actions.openCheckoutUnlocked();
    expect(second.status).toBe('ok');
    expect(seenOpIds).toHaveLength(2);
    expect(seenOpIds[0]).toBe(seenOpIds[1]);
    expect(navigated).toEqual([
      `https://ogabassey.usebaci.com/cart#handoff=ch1.tok.sig&hid=${HANDOFF_ID}`,
    ]);
    expect(readEdgeCartSession('ogabassey', now, storage)).toBeNull();
  });
});
