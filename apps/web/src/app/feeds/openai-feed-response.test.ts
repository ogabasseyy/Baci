import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPublicOpenAIFeedResponse } from '@/app/feeds/openai-feed-response';

const mockResolveStorefrontMerchantFromRequest = vi.fn();
const mockGetCachedOpenAIFeedData = vi.fn();
const mockGenerateOpenAIFeed = vi.fn();
const mockGenerateCurrentOpenAIProductFeed = vi.fn();

vi.mock('@/lib/storefront-merchant', () => ({
  resolveStorefrontMerchantFromRequest: (...args: unknown[]) =>
    mockResolveStorefrontMerchantFromRequest(...args),
}));

vi.mock('@/app/api/feed/openai/feed-data', () => ({
  getCachedOpenAIFeedData: (...args: unknown[]) =>
    mockGetCachedOpenAIFeedData(...args),
}));

vi.mock('@/app/api/feed/openai/legacy-feed-generator', () => ({
  generateOpenAIFeed: (...args: unknown[]) => mockGenerateOpenAIFeed(...args),
}));

vi.mock('@/app/api/feed/openai/current-feed-generator', () => ({
  generateCurrentOpenAIProductFeed: (...args: unknown[]) =>
    mockGenerateCurrentOpenAIProductFeed(...args),
}));

describe('createPublicOpenAIFeedResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockResolveStorefrontMerchantFromRequest.mockResolvedValue({
      success: true,
      identifier: 'ogabassey',
      merchant: {
        id: 'merchant-1',
        slug: 'ogabassey',
        business_name: 'Ogabassey',
        is_published: true,
        payout_currency: 'NGN',
        country: 'NG',
      },
    });
    mockGetCachedOpenAIFeedData.mockResolvedValue({
      products: [{ id: 'product-1', name: 'iPhone 16' }],
    });
    mockGenerateOpenAIFeed.mockReturnValue(['{"id":"legacy-product-1"}']);
    mockGenerateCurrentOpenAIProductFeed.mockReturnValue([
      '{"id":"current-product-1"}',
    ]);
  });

  it('selects the legacy OpenAI generator for the legacy public feed', async () => {
    const response = await createPublicOpenAIFeedResponse(
      new NextRequest('https://ogabassey.com/feeds/openai.jsonl', {
        headers: { host: 'ogabassey.com' },
      }),
      'legacy'
    );

    await expect(response.text()).resolves.toBe('{"id":"legacy-product-1"}');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(mockGenerateOpenAIFeed).toHaveBeenCalledOnce();
    expect(mockGenerateCurrentOpenAIProductFeed).not.toHaveBeenCalled();
  });

  it('selects the current OpenAI generator for the current agent feed', async () => {
    const response = await createPublicOpenAIFeedResponse(
      new NextRequest('https://ogabassey.com/feeds/agent-products.jsonl', {
        headers: { host: 'ogabassey.com' },
      }),
      'current'
    );

    await expect(response.text()).resolves.toBe('{"id":"current-product-1"}');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(mockGenerateCurrentOpenAIProductFeed).toHaveBeenCalledOnce();
    expect(mockGenerateOpenAIFeed).not.toHaveBeenCalled();
  });

  it('fails closed with 404 no-store for unpublished or agent-opted-out storefronts without loading products', async () => {
    for (const merchant of [
      {
        id: 'merchant-unpub',
        slug: 'draft-shop',
        business_name: 'Draft Shop',
        is_published: false,
      },
      {
        id: 'merchant-optout',
        slug: 'private-shop',
        business_name: 'Private Shop',
        is_published: true,
        storefront_brand_settings: { allow_agent_discovery: false },
      },
    ]) {
      mockResolveStorefrontMerchantFromRequest.mockResolvedValueOnce({
        success: true,
        identifier: merchant.slug,
        merchant,
      });

      const response = await createPublicOpenAIFeedResponse(
        new NextRequest(
          `https://${merchant.slug}.usebaci.com/feeds/agent-products.jsonl`,
          {
            headers: { host: `${merchant.slug}.usebaci.com` },
          }
        ),
        'current'
      );

      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(mockGetCachedOpenAIFeedData).not.toHaveBeenCalled();
    }
  });

  it('returns retryable 503 no-store on storefront resolution lookup failure', async () => {
    mockResolveStorefrontMerchantFromRequest.mockResolvedValueOnce({
      success: false,
      status: 500,
      error: 'Failed to resolve storefront for OpenAI product feed',
      cause: new Error('db timeout'),
    });

    const response = await createPublicOpenAIFeedResponse(
      new NextRequest('https://ogabassey.com/feeds/agent-products.jsonl', {
        headers: { host: 'ogabassey.com' },
      }),
      'current'
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(mockGetCachedOpenAIFeedData).not.toHaveBeenCalled();
  });
});
