import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveContext: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(async () => ({ valid: true })),
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: vi.fn(() => ({})),
}));
vi.mock('@/lib/cart/request-context', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/cart/request-context'
  );
  return {
    ...actual,
    cachedCartMerchantLookups: () => ({
      features: vi.fn(),
      rpcClient: { rpc: vi.fn() },
    }),
    resolveCartRequestContext: mocks.resolveContext,
  };
});

import { POST as postCommand } from './commands/route';
import { POST as postHandoff } from './handoff/route';
import { GET as getCart, POST as postCart } from './route';

describe('cart routes pre-resolution 503 CORS preservation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('preserves cookieless Access-Control-Allow-Origin across cart read, create, commands, and handoff issue when resolveCartRequestContext returns temporarily_unavailable or throws', async () => {
    const cases = [
      {
        call: () =>
          getCart(
            new NextRequest(
              'https://api.usebaci.com/api/storefront/cart?merchantSlug=ogabassey',
              {
                headers: {
                  host: 'api.usebaci.com',
                  origin: 'https://ogabassey.mybaci.store',
                },
                method: 'GET',
              }
            )
          ),
        name: 'GET /cart',
      },
      {
        call: () =>
          postCart(
            new NextRequest(
              'https://api.usebaci.com/api/storefront/cart?merchantSlug=ogabassey',
              {
                body: JSON.stringify({ operationId: 'op-1' }),
                headers: {
                  'content-type': 'application/json',
                  host: 'api.usebaci.com',
                  origin: 'https://ogabassey.mybaci.store',
                },
                method: 'POST',
              }
            )
          ),
        name: 'POST /cart',
      },
      {
        call: () =>
          postCommand(
            new NextRequest(
              'https://api.usebaci.com/api/storefront/cart/commands?merchantSlug=ogabassey',
              {
                body: JSON.stringify({}),
                headers: {
                  'content-type': 'application/json',
                  host: 'api.usebaci.com',
                  origin: 'https://ogabassey.mybaci.store',
                },
                method: 'POST',
              }
            )
          ),
        name: 'POST /cart/commands',
      },
      {
        call: () =>
          postHandoff(
            new NextRequest(
              'https://api.usebaci.com/api/storefront/cart/handoff?merchantSlug=ogabassey',
              {
                body: JSON.stringify({}),
                headers: {
                  'content-type': 'application/json',
                  host: 'api.usebaci.com',
                  origin: 'https://ogabassey.mybaci.store',
                },
                method: 'POST',
              }
            )
          ),
        name: 'POST /cart/handoff',
      },
    ];

    for (const entry of cases) {
      mocks.resolveContext.mockResolvedValueOnce({
        error: 'temporarily_unavailable',
        ok: false,
      });
      const unavailable = await entry.call();
      expect(unavailable.status, entry.name).toBe(503);
      expect(
        unavailable.headers.get('Access-Control-Allow-Origin'),
        entry.name
      ).toBe('https://ogabassey.mybaci.store');
      expect(
        unavailable.headers.get('Access-Control-Allow-Credentials'),
        entry.name
      ).toBeNull();

      mocks.resolveContext.mockRejectedValueOnce(new Error('rpc timeout'));
      const thrown = await entry.call();
      expect(thrown.status, `${entry.name} throw`).toBe(503);
      expect(
        thrown.headers.get('Access-Control-Allow-Origin'),
        `${entry.name} throw`
      ).toBe('https://ogabassey.mybaci.store');

      mocks.resolveContext.mockResolvedValueOnce({
        error: 'merchant_unavailable',
        ok: false,
      });
      const unenrolled = await entry.call();
      expect(
        unenrolled.headers.get('Access-Control-Allow-Origin'),
        `${entry.name} unenrolled`
      ).toBeNull();
    }
  });
});
