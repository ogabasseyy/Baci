// @vitest-environment jsdom
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const distributedBuckets = vi.hoisted(
  () => new Map<string, { count: number; reset: number }>()
);
const mockGetRedis = vi.hoisted(() => vi.fn<() => object | null>(() => ({})));
const mockRatelimit = vi.hoisted(() => {
  const ctor = vi.fn(function MockRatelimit(opts: { limiter: string }) {
    const [maxPart, secondsPart] = opts.limiter.split(':');
    const max = Number(maxPart);
    const windowMs = Number(secondsPart) * 1_000;
    return {
      limit: vi.fn(async (key: string) => {
        const now = Date.now();
        let entry = distributedBuckets.get(`${opts.limiter}:${key}`);
        if (!entry || now > entry.reset) {
          entry = { count: 0, reset: now + windowMs };
        }
        entry.count += 1;
        distributedBuckets.set(`${opts.limiter}:${key}`, entry);
        return {
          limit: max,
          remaining: Math.max(0, max - entry.count),
          reset: entry.reset,
          success: entry.count <= max,
        };
      }),
    };
  });
  const spec = (max: number, win: string) =>
    `${max}:${Number.parseInt(win, 10)}`;
  return Object.assign(ctor, {
    fixedWindow: vi.fn(spec),
    slidingWindow: vi.fn(spec),
  });
});

vi.mock('@upstash/ratelimit', () => ({ Ratelimit: mockRatelimit }));
vi.mock('@/lib/redis', () => ({ getRedis: mockGetRedis }));

import { fetchDestinationCart } from '@/components/storefront/cart/cart-handoff-destination';
import { postHandoffRedeem } from '@/components/storefront/cart/cart-handoff-redeem';
import { postChatwootBridgeJson } from '@/components/storefront/ogabassey/components/chat/chatwoot-bridge-request';
import { loadCartReceiveAccess } from '@/hooks/cart/cart-realtime-client';
import { getCartClientCredential } from '@/hooks/cart/client-credential';
import { bootstrapSharedCart } from '@/hooks/cart/shared-cart-bootstrap-client';
import { prepareSharedCartCheckout } from '@/hooks/cart/shared-cart-checkout-client';
import {
  createSharedCart,
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from '@/hooks/cart/shared-cart-client';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  __resetRateLimitStoreForTesting,
  checkRateLimit,
} from '@/lib/rate-limit';

let browserCookieHeader = '';

describe('shipped cart clients send CGNAT credentials across all eligible paths', () => {
  beforeEach(() => {
    distributedBuckets.clear();
    mockGetRedis.mockReturnValue({});
    __resetRateLimitStoreForTesting();
    window.localStorage.clear();
    browserCookieHeader = '';
    vi.spyOn(document, 'cookie', 'get').mockImplementation(
      () => browserCookieHeader
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubEnv('VERCEL', '1');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    browserCookieHeader = '';
    distributedBuckets.clear();
    __resetRateLimitStoreForTesting();
  });

  it('keeps concurrent chat and realtime traffic separate behind one carrier address', async () => {
    // Replay a busy minute including refresh, quantity changes and checkout.
    // Each group captures its own browser storage before awaiting the network.
    browserCookieHeader = 'csrf-token=chat';
    const denied: string[] = [];
    const seen = new Set<string | null>();
    const shoppers = new Set<string | null>();
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      const credential = headers.get('x-baci-client-credential');
      if (input.includes('/checkout-turn')) {
        expect(credential).toBeNull();
      } else {
        seen.add(credential);
      }
      headers.set('x-real-ip', '102.89.34.99');
      const req = new NextRequest(new URL(input, 'https://ogabassey.com'), {
        headers,
        method: init.method,
      });
      if (!(await checkRateLimit(req)).allowed) {
        denied.push(req.nextUrl.pathname);
        return new Response(null, { status: 429 });
      }
      return Response.json({ topic: 't', token: 't', expiresAt: 't' });
    });

    const jobs = Array.from({ length: 100 }, () => {
      window.localStorage.clear();
      const store = 'ogabassey';
      shoppers.add(getCartClientCredential(store));
      const post = (path: string) =>
        postChatwootBridgeJson(`/api/storefront/chatwoot/${path}`, {}, store);
      return Promise.allSettled([
        ...Array.from({ length: 17 }, () => post('context/authorize')),
        ...Array.from({ length: 6 }, () => loadCartReceiveAccess(store)),
        post('context/challenge'),
        post('context/verify'),
        post('cart/add'),
        post('cart/quantity'),
        post('products'),
        post('context/challenge'),
        post('checkout-turn'),
      ]);
    });
    const results = (await Promise.all(jobs)).flat();
    expect(denied).toHaveLength(0);
    expect(
      results.every((r) => r.status === 'fulfilled' && r.value !== null)
    ).toBe(true);
    expect(seen.has(null)).toBe(false);
    expect(seen.size).toBe(100);
    expect(seen).toEqual(shoppers);
  });

  it('keeps paid checkout and address calls under the shared network budget across different browser identifiers', async () => {
    const take = (route: string, index: number) =>
      checkRateLimit(
        new NextRequest(
          `https://ogabassey.com/api/storefront/chatwoot/${route}`,
          {
            method: 'POST',
            headers: {
              'x-real-ip': '102.89.34.99',
              'x-baci-client-credential': `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
            },
          }
        )
      );
    for (let i = 0; i < 100; i++) {
      const route = i % 2 ? 'checkout-turn' : 'delivery-confirmation';
      expect((await take(route, i)).allowed).toBe(true);
    }
    expect((await take('checkout-turn', 100)).allowed).toBe(false);
    expect((await take('delivery-confirmation', 101)).allowed).toBe(false);
    expect((await take('context/authorize', 102)).allowed).toBe(true);
  });

  it('routes 150 cold cookieless shoppers behind one carrier IP through real /api/csrf initialization, handoff bootstrap + redeem, snapshot, create, command, and checkout without hitting 429 or 403', async () => {
    const sharedCgnatIp = '102.89.34.99';
    let csrfCounter = 0;
    const fetchThroughMiddleware = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        const headers = new Headers(init?.headers);
        headers.set('x-real-ip', sharedCgnatIp);
        if (browserCookieHeader && !headers.has('cookie')) {
          headers.set('cookie', browserCookieHeader);
        }
        const req = new NextRequest(`https://ogabassey.usebaci.com${path}`, {
          headers,
          method,
        });
        const rateLimit = await checkRateLimit(req);
        if (!rateLimit.allowed) {
          return new Response(JSON.stringify({ code: 'quota_exceeded' }), {
            status: 429,
          });
        }
        expect(headers.get('x-baci-client-credential')).toMatch(
          /^[0-9a-f-]{36}$/i
        );
        if (path === '/api/csrf') {
          csrfCounter += 1;
          const token = `csrf-minted-${csrfCounter}`;
          browserCookieHeader = `csrf-token=${token}`;
          return new Response(JSON.stringify({ token }), { status: 200 });
        }
        const csrfCheck = await checkCsrfProtection(req);
        if (!csrfCheck.valid) {
          return (
            csrfCheck.response ??
            new Response(JSON.stringify({ error: 'Invalid CSRF token' }), {
              status: 403,
            })
          );
        }
        return new Response(
          JSON.stringify({
            cart: {
              cartId: '22222222-2222-4222-8222-222222222222',
              currency: 'NGN',
              estimatedTotals: false,
              expiresAt: '2099-01-01T00:00:00Z',
              lines: [],
              merchantId: '11111111-1111-4111-8111-111111111111',
              state: 'active',
              subtotalMinor: 0,
              totalMinor: 0,
              version: 1,
            },
            databaseNow: new Date().toISOString(),
            expiresAt: '2099-01-01T00:05:00Z',
            merchant: {
              id: '11111111-1111-4111-8111-111111111111',
              slug: 'ogabassey',
            },
            replayed: false,
            sessionExpiresAt: new Date(Date.now() + 600_000).toISOString(),
            sessionReused: false,
            snapshot: {
              cartId: '22222222-2222-4222-8222-222222222222',
              cartVersion: 1,
              checkoutSessionId: '55555555-5555-4555-8555-555555555555',
              estimates: {
                currency: 'NGN',
                lineCount: 0,
                subtotalMinor: 0,
                unavailableCount: 0,
              },
              generation: 1,
              lines: [],
              merchantId: '11111111-1111-4111-8111-111111111111',
            },
          }),
          { headers: { date: new Date().toUTCString() }, status: 200 }
        );
      }
    );
    vi.stubGlobal('fetch', fetchThroughMiddleware);

    for (let shopper = 0; shopper < 150; shopper++) {
      window.localStorage.clear();
      browserCookieHeader = '';
      expect((await fetchDestinationCart('ogabassey')).status).toBe('checked');
      await expect(
        postHandoffRedeem(
          {
            bootstrapRequired: { current: true },
            handoffId: `hid-${shopper}`,
            merchantSlug: 'ogabassey',
            onAttemptConsumed: vi.fn(),
            onMergeConflict: vi.fn(),
            onTerminalOutcome: vi.fn(),
            refreshPreview: vi.fn(async () => null),
            setConflicts: vi.fn(),
            setLoadError: vi.fn(),
            setRedeemError: vi.fn(),
            setRedeeming: vi.fn(),
            setResolutions: vi.fn(),
          },
          { choice: 'connect' }
        )
      ).resolves.toBe(true);
      expect(
        (
          await createSharedCart(
            { operationId: `op-c-${shopper}` },
            'ogabassey'
          )
        ).ok
      ).toBe(true);
      expect((await fetchSharedCartSnapshot(undefined, 'ogabassey')).ok).toBe(
        true
      );
      expect(
        (
          await sendSharedCartCommand(
            {
              command: { type: 'clear' },
              expectedVersion: 1,
              operationId: `op-m-${shopper}`,
            },
            'ogabassey'
          )
        ).ok
      ).toBe(true);
      expect(
        (
          await prepareSharedCartCheckout(
            {
              cartId: '22222222-2222-4222-8222-222222222222',
              expectedVersion: 1,
              operationId: `op-p-${shopper}`,
            },
            'ogabassey'
          )
        ).ok
      ).toBe(true);
    }
    expect(csrfCounter).toBe(150);

    // Reusing one credential past the 20/min bootstrap budget surfaces quota_exceeded on the 21st call.
    window.localStorage.clear();
    browserCookieHeader = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      expect((await bootstrapSharedCart('ogabassey')).ok).toBe(true);
    }
    await expect(bootstrapSharedCart('ogabassey')).resolves.toMatchObject({
      code: 'rate_limited',
      ok: false,
      retryable: true,
    });
  });
});
