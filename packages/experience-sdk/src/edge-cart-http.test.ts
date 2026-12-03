import { describe, expect, it, vi } from 'vitest';
import {
  createEdgeCartHttpTransport,
  mapServerCartErrorCode,
  normalizeEdgeApiOrigin,
} from './edge-cart-http';
import type { StorageLike } from './edge-cart-storage';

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

describe('edge-cart-http', () => {
  it('maps server cart error codes accurately and distinguishes 409 codes from version_conflict', () => {
    expect(
      mapServerCartErrorCode(409, 'idempotency_conflict', 'INVALID_REQUEST')
    ).toBe('IDEMPOTENCY_CONFLICT');
    expect(mapServerCartErrorCode(409, 'cart_locked', 'INVALID_REQUEST')).toBe(
      'SNAPSHOT_STALE'
    );
    expect(
      mapServerCartErrorCode(409, 'refresh_required', 'INVALID_REQUEST')
    ).toBe('SNAPSHOT_STALE');
    expect(mapServerCartErrorCode(429, 'rate_limited', 'INVALID_REQUEST')).toBe(
      'QUOTA_EXCEEDED'
    );
    expect(normalizeEdgeApiOrigin('https://api.usebaci.com')).toBe(
      'https://api.usebaci.com'
    );
    expect(() => normalizeEdgeApiOrigin('ws://localhost:3000')).toThrow();
  });

  it('distinguishes timeout aborts from non-timeout network rejections and rejects invalid bootstrap proofs', async () => {
    const storage = createMapStorage();
    const transport = createEdgeCartHttpTransport({
      apiOrigin: 'https://api.usebaci.com',
      merchantSlug: 'ogabassey',
      defaultCurrency: 'NGN',
      timeoutMs: 15,
      nowFn: () => 1_700_000_000_000,
      storage,
      fetchFn: vi.fn((_url, init) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('Aborted'));
          });
        });
      }) as unknown as typeof fetch,
    });

    const timedOut = await transport.requestJson('/api/storefront/cart', {
      method: 'GET',
    });
    expect(timedOut).toEqual({
      ok: false,
      timedOut: true,
      status: 0,
      data: {},
    });

    const badBootstrapTransport = createEdgeCartHttpTransport({
      apiOrigin: 'https://api.usebaci.com',
      merchantSlug: 'ogabassey',
      defaultCurrency: 'NGN',
      timeoutMs: 1000,
      nowFn: () => 1_700_000_000_000,
      storage,
      fetchFn: vi.fn(
        async () =>
          new Response(JSON.stringify({ proof: 'bad' }), { status: 201 })
      ) as unknown as typeof fetch,
    });
    expect(await badBootstrapTransport.bootstrapSession()).toBeNull();
  });
});
