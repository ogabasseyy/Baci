import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rpcHandoffMerchantId, rpcPreviewHandoff } from '@/lib/cart/handoff';
import { resolveCartMerchant } from '@/lib/cart/request-context';
import { previewCartHandoffResponse } from './preview-handoff';

vi.mock('@/lib/cart/handoff', () => ({
  rpcHandoffMerchantId: vi.fn(),
  rpcPreviewHandoff: vi.fn(),
}));
vi.mock('@/lib/cart/quota-identity', () => ({
  CART_HANDOFF_PREVIEW_SCOPE: 'handoff-preview',
  checkAnonymousCartQuota: vi.fn(async () => ({
    allowed: true,
    degraded: false,
    limit: 120,
    remaining: 119,
    resetTime: Date.now() + 60_000,
  })),
}));
vi.mock('@/lib/cart/request-context', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/cart/request-context'
  );
  return {
    ...actual,
    createAnonMerchantFeatureLookup: vi.fn(() => async () => ({
      premium_features: ['edge_anonymous_cart'],
    })),
    resolveCartMerchant: vi.fn(),
  };
});
vi.mock('@/lib/cart/scoped-client', () => ({
  createCartPreviewClient: vi.fn(() => ({})),
}));
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: vi.fn(() => ({})) }));
vi.mock('@/lib/slug-alias-cache', () => ({ getCurrentSlugForAlias: vi.fn() }));

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const HANDOFF_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VALID_TOKEN = 'ch1.eyJ2IjoiY2gxIn0.signature';

describe('previewCartHandoffResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects cross-origin preview when Origin belongs to a different merchant than the handoff grant', async () => {
    vi.mocked(rpcHandoffMerchantId).mockResolvedValueOnce(MERCHANT_ID);
    vi.mocked(resolveCartMerchant).mockResolvedValueOnce({
      merchant: {
        customDomain: null,
        id: '22222222-2222-4222-8222-222222222222',
        slug: 'other-store',
      },
      ok: true,
    });

    const response = await previewCartHandoffResponse(
      new NextRequest(
        `https://api.usebaci.com/api/storefront/cart/handoff?handoff_id=${HANDOFF_ID}`,
        {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://other-store.mybaci.store',
            'x-handoff-token': VALID_TOKEN,
          },
        }
      )
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(rpcPreviewHandoff).not.toHaveBeenCalled();
  });

  it('never logs x-handoff-token header values when an unexpected preview error occurs', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.mocked(rpcHandoffMerchantId).mockRejectedValueOnce(
        new Error('db timeout')
      );

      const response = await previewCartHandoffResponse(
        new NextRequest(
          `https://api.usebaci.com/api/storefront/cart/handoff?handoff_id=${HANDOFF_ID}`,
          {
            headers: {
              host: 'api.usebaci.com',
              'x-handoff-token': VALID_TOKEN,
            },
          }
        )
      );

      expect(response.status).toBe(503);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(VALID_TOKEN);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
