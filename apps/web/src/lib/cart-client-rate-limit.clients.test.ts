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
vi.mock('@/lib/csrf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/csrf')>();
  return {
    ...actual,
    getClientCsrfToken: () => 'csrf-test-token',
  };
});

import { fetchDestinationCart } from '@/components/storefront/cart/cart-handoff-destination';
import { postHandoffRedeem } from '@/components/storefront/cart/cart-handoff-redeem';
import { bootstrapSharedCart } from '@/hooks/cart/shared-cart-bootstrap-client';
import {
  createSharedCart,
  fetchSharedCartSnapshot,
  prepareSharedCartCheckout,
  sendSharedCartCommand,
} from '@/hooks/cart/shared-cart-client';
import {
  __resetRateLimitStoreForTesting,
  checkRateLimit,
} from '@/lib/rate-limit';

describe('shipped cart clients send CGNAT credentials across all eligible paths', () => {
  beforeEach(() => {
    distributedBuckets.clear();
    mockGetRedis.mockReturnValue({});
    __resetRateLimitStoreForTesting();
    window.localStorage.clear();
    vi.stubEnv('VERCEL', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    distributedBuckets.clear();
    __resetRateLimitStoreForTesting();
  });

  it('routes real snapshot, create, command, checkout, destination, and handoff-redeem client calls for 30 shoppers behind one carrier IP without hitting 20/min or 100/min IP limits', async () => {
    const sharedCgnatIp = '102.89.34.99';
    const fetchThroughMiddleware = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        const headers = new Headers(init?.headers);
        headers.set('x-real-ip', sharedCgnatIp);
        const req = new NextRequest(`https://ogabassey.usebaci.com${path}`, {
          headers,
          method: init?.method ?? 'GET',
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

    for (let shopper = 0; shopper < 30; shopper++) {
      window.localStorage.clear();
      expect((await bootstrapSharedCart('ogabassey')).ok).toBe(true);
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
      expect((await fetchDestinationCart('ogabassey')).status).toBe('checked');
      await expect(
        postHandoffRedeem(
          {
            bootstrapRequired: { current: false },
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
    }

    // Reusing one credential past the 20/min bootstrap budget surfaces quota_exceeded on the 21st call.
    window.localStorage.clear();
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
