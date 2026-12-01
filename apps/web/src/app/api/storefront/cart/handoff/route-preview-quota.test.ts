import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAnonymousCartQuota } from '@/lib/cart/quota-identity';
import { __resetCartQuotaStoreForTesting } from '@/lib/cart/request-context';
import { GET } from './route';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const CART_ID = '22222222-2222-4222-8222-222222222222';
const TEST_SECRET = 'test-cart-session-secret-min-32-chars!!';
const HANDOFF_URL = 'https://ogabassey.usebaci.com/api/storefront/cart/handoff';

const mocks = vi.hoisted(() => ({
  handoffMerchantId: null as string | null,
  previewCalls: 0,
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
    rpc: vi.fn(async () => ({
      data: [
        {
          business_name: 'Oga Store',
          custom_domain: null,
          id: MERCHANT_ID,
          is_published: true,
          slug: 'ogabassey',
        },
      ],
      error: null,
    })),
  }),
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: async () => null,
}));

vi.mock('@/lib/cart/scoped-client', () => ({
  createCartPreviewClient: (handoffId: string) => ({
    rpc: vi.fn(async (name: string, args: unknown) => {
      expect((args as { p_handoff_id: string }).p_handoff_id).toBe(handoffId);
      if (name === 'commerce_cart_handoff_merchant') {
        return { data: mocks.handoffMerchantId, error: null };
      }
      mocks.previewCalls += 1;
      return { data: mocks.previewPayload, error: null };
    }),
  }),
  createCartScopedClient: vi.fn(),
}));

function rawState() {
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
  };
}

const savedSecret = process.env.CART_SESSION_SECRET;
const consoleError = console.error;

beforeEach(() => {
  vi.clearAllMocks();
  __resetCartQuotaStoreForTesting();
  mocks.handoffMerchantId = null;
  mocks.previewCalls = 0;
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

describe('GET /api/storefront/cart/handoff quota enforcement', () => {
  function getPreview(handoffId: string) {
    return GET(
      new NextRequest(`${HANDOFF_URL}?handoff_id=${handoffId}`, {
        headers: { 'x-handoff-token': 'ch1.fixture.token' },
        method: 'GET',
      })
    );
  }

  it('applies the per-client quota before running the preview RPC', async () => {
    mocks.previewPayload = {
      code: null,
      expiresAt: '2026-10-12T06:05:00.000Z',
      merchant: { id: MERCHANT_ID, slug: 'ogabassey' },
      ok: true,
      snapshot: rawState(),
      status: 'pending',
    };
    const probe = new NextRequest(
      `${HANDOFF_URL}?handoff_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      {
        headers: { 'x-handoff-token': 'ch1.fixture.token' },
        method: 'GET',
      }
    );
    for (let index = 0; index < 120; index += 1) {
      await checkAnonymousCartQuota(probe, {
        merchantId: 'handoff-preview',
        operation: 'handoff_preview',
      });
    }
    const previewCallsBefore = mocks.previewCalls;

    const response = await getPreview('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

    expect(response.status).toBe(429);
    expect((await response.json()).code).toBe('quota_exceeded');
    expect(mocks.previewCalls).toBe(previewCallsBefore);
  });

  it('applies the merchant quota before the preview RPC assembles anything', async () => {
    mocks.handoffMerchantId = MERCHANT_ID;
    mocks.previewPayload = {
      code: null,
      expiresAt: '2026-10-12T06:05:00.000Z',
      merchant: { id: MERCHANT_ID, slug: 'ogabassey' },
      ok: true,
      snapshot: rawState(),
      status: 'pending',
    };
    const probe = new NextRequest(
      `${HANDOFF_URL}?handoff_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      {
        headers: { 'x-handoff-token': 'ch1.fixture.token' },
        method: 'GET',
      }
    );
    for (let index = 0; index < 120; index += 1) {
      await checkAnonymousCartQuota(probe, {
        merchantId: MERCHANT_ID,
        operation: 'handoff_preview',
      });
    }
    const previewCallsBefore = mocks.previewCalls;

    const response = await getPreview('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

    expect(response.status).toBe(429);
    expect((await response.json()).code).toBe('quota_exceeded');
    expect(mocks.previewCalls).toBe(previewCallsBefore);
  });
});
