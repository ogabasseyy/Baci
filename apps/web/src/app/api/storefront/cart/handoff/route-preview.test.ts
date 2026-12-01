import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartPrincipal } from '@/lib/cart/principal';
import { __resetCartQuotaStoreForTesting } from '@/lib/cart/request-context';
import { GET } from './route';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const CART_ID = '22222222-2222-4222-8222-222222222222';
const TEST_SECRET = 'test-cart-session-secret-min-32-chars!!';

const mocks = vi.hoisted(() => ({
  alias: null as string | null,
  capturedPrincipal: null as CartPrincipal | null,
  cartError: null as unknown,
  cartPayload: null as unknown,
  cartRpcCalls: [] as { args: unknown; name: string }[],
  handoffMerchantError: null as unknown,
  handoffMerchantId: null as string | null,
  locatorArgs: null as unknown,
  merchantError: null as unknown,
  merchantRows: [] as unknown[],
  previewCalls: 0,
  previewError: null as unknown,
  previewPayload: null as unknown,
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({
            data: { premium_features: ['shared_cart'] },
            error: null,
          })),
        })),
      })),
    })),
    rpc: vi.fn(async (name: string) => {
      if (
        name === 'commerce_cart_preview_handoff' ||
        name === 'commerce_cart_handoff_merchant'
      ) {
        throw new Error('Preview RPC must never use the anonymous client');
      }
      return { data: mocks.merchantRows, error: mocks.merchantError };
    }),
  }),
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: async () => mocks.alias,
}));

vi.mock('@/lib/cart/scoped-client', () => ({
  createCartPreviewClient: (handoffId: string) => ({
    rpc: vi.fn(async (name: string, args: unknown) => {
      expect((args as { p_handoff_id: string }).p_handoff_id).toBe(handoffId);
      if (name === 'commerce_cart_handoff_merchant') {
        mocks.locatorArgs = args;
        if (mocks.handoffMerchantError instanceof Error) {
          throw mocks.handoffMerchantError;
        }
        return {
          data: mocks.handoffMerchantId,
          error: mocks.handoffMerchantError,
        };
      }
      mocks.previewCalls += 1;
      return { data: mocks.previewPayload, error: mocks.previewError };
    }),
  }),
  createCartScopedClient: (principal: CartPrincipal) => {
    mocks.capturedPrincipal = principal;
    return {
      rpc: vi.fn(async (name: string, args: unknown) => {
        mocks.cartRpcCalls.push({ args, name });
        if (mocks.cartError instanceof Error) throw mocks.cartError;
        return { data: mocks.cartPayload, error: mocks.cartError };
      }),
    };
  },
}));

function merchantRow(overrides: Record<string, unknown> = {}) {
  return {
    business_name: 'Oga Store',
    custom_domain: null,
    id: MERCHANT_ID,
    is_published: true,
    slug: 'ogabassey',
    ...overrides,
  };
}

function rawState(overrides: Record<string, unknown> = {}) {
  return {
    cartId: CART_ID,
    checkoutSessionId: null,
    currency: 'NGN',
    expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
    lines: [],
    merchantId: MERCHANT_ID,
    replayed: false,
    state: 'active',
    version: 3,
    ...overrides,
  };
}

const savedSecret = process.env.CART_SESSION_SECRET;
const consoleError = console.error;

beforeEach(() => {
  vi.clearAllMocks();
  __resetCartQuotaStoreForTesting();
  mocks.alias = null;
  mocks.capturedPrincipal = null;
  mocks.cartError = null;
  mocks.cartPayload = null;
  mocks.cartRpcCalls = [];
  mocks.handoffMerchantError = null;
  mocks.handoffMerchantId = null;
  mocks.locatorArgs = null;
  mocks.merchantError = null;
  mocks.merchantRows = [merchantRow()];
  mocks.previewCalls = 0;
  mocks.previewError = null;
  mocks.previewPayload = null;
  process.env.CART_SESSION_SECRET = TEST_SECRET;
  console.error = vi.fn();
});

afterEach(() => {
  __resetCartQuotaStoreForTesting();
  console.error = consoleError;
  if (savedSecret === undefined) {
    delete process.env.CART_SESSION_SECRET;
  } else {
    process.env.CART_SESSION_SECRET = savedSecret;
  }
});

const HANDOFF_URL = 'https://ogabassey.usebaci.com/api/storefront/cart/handoff';

describe('GET /api/storefront/cart/handoff', () => {
  function getPreview(handoffId: string | null) {
    const url =
      handoffId === null
        ? HANDOFF_URL
        : `${HANDOFF_URL}?handoff_id=${handoffId}`;
    return GET(
      new NextRequest(url, {
        headers: { 'x-handoff-token': 'ch1.fixture.token' },
        method: 'GET',
      })
    );
  }

  it('previews a pending grant without consuming or authenticating', async () => {
    mocks.handoffMerchantId = MERCHANT_ID;
    mocks.previewPayload = {
      code: null,
      expiresAt: '2026-10-12T06:05:00.000Z',
      merchant: { id: MERCHANT_ID, slug: 'ogabassey' },
      ok: true,
      snapshot: rawState(),
      status: 'pending',
    };

    const response = await getPreview('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const payload = await response.json();
    expect(payload.status).toBe('pending');
    expect(payload.snapshot.version).toBe(3);
    expect(payload.merchant).toEqual({ id: MERCHANT_ID, slug: 'ogabassey' });
    expect(mocks.capturedPrincipal).toBeNull();
    expect(mocks.cartRpcCalls).toHaveLength(0);
    expect(mocks.locatorArgs).toEqual({
      p_handoff_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      p_token: 'ch1.fixture.token',
    });
  });

  it('reports consumed and expired links as statuses, unknown as 404', async () => {
    mocks.handoffMerchantId = MERCHANT_ID;
    for (const status of ['consumed', 'expired'] as const) {
      mocks.previewPayload = {
        code: null,
        expiresAt: '2026-10-12T06:05:00.000Z',
        ok: true,
        status,
      };
      const response = await getPreview('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
      expect(response.status).toBe(200);
      expect((await response.json()).status).toBe(status);
    }

    mocks.previewPayload = { code: 'not_found', ok: false };
    const missing = await getPreview('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(missing.status).toBe(404);
    expect((await missing.json()).code).toBe('not_found');
  });

  it('fails closed without the preview RPC when the locator resolves nothing', async () => {
    mocks.handoffMerchantId = null;
    mocks.previewPayload = {
      code: null,
      expiresAt: '2026-10-12T06:05:00.000Z',
      merchant: { id: MERCHANT_ID, slug: 'ogabassey' },
      ok: true,
      snapshot: rawState(),
      status: 'pending',
    };
    const previewCallsBefore = mocks.previewCalls;

    const response = await getPreview('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe('not_found');
    expect(mocks.previewCalls).toBe(previewCallsBefore);
  });

  it('rejects missing and malformed preview ids', async () => {
    expect((await getPreview(null)).status).toBe(400);
    expect((await getPreview('not-a-uuid')).status).toBe(400);
  });

  it('rejects an overlong pairing token before any database call', async () => {
    const previewCallsBefore = mocks.previewCalls;
    const token = `ch1.${'x'.repeat(2049 - 'ch1.'.length)}`;
    expect(token).toHaveLength(2049);
    const response = await GET(
      new NextRequest(
        `${HANDOFF_URL}?handoff_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
        {
          headers: { 'x-handoff-token': token },
          method: 'GET',
        }
      )
    );
    expect(response.status).toBe(404);
    expect(mocks.previewCalls).toBe(previewCallsBefore);
    expect(mocks.locatorArgs).toBeNull();
  });

  it('preserves cookieless Access-Control-Allow-Origin when the handoff locator throws on an admitted edge origin', async () => {
    mocks.handoffMerchantError = new Error('locator rpc failed');
    const response = await GET(
      new NextRequest(
        'https://api.usebaci.com/api/storefront/cart/handoff?handoff_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://ogabassey.mybaci.store',
            'x-handoff-token': 'ch1.fixture.token',
          },
          method: 'GET',
        }
      )
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  });
});
