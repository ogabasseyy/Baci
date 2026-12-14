import { cacheLife } from 'next/cache';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getCachedProductLcpHint,
  getCachedProductWithDetails,
} from '@/lib/cached-data';
import {
  buildCachedDataTestHarness,
  type CachedDataTestHarness,
  resetMockCreateClient,
} from '@/lib/cached-data.test-utils';
import { applyPdpCacheLife } from './apply-pdp-cache-life';

vi.mock('@/env', () => ({
  getSupabaseUrl: vi.fn(() => 'https://test.supabase.co'),
  getSupabaseAnonKey: vi.fn(() => 'test-anon-key'),
  getSupabaseServiceRoleKey: vi.fn(() => 'test-service-role-key'),
}));

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('react', () => ({ cache: vi.fn((fn) => fn) }));
vi.mock('@supabase/supabase-js', async () => {
  const { getMockCreateClient } = await import('@/lib/cached-data.test-utils');
  return {
    createClient: (...args: unknown[]) => {
      const createClient = getMockCreateClient();
      if (!createClient) {
        return {
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: vi.fn(),
                single: vi.fn(),
                eq: vi.fn(),
              }),
            }),
          }),
          auth: { getUser: vi.fn() },
        };
      }
      return createClient(...args);
    },
  };
});

let harness: CachedDataTestHarness;

beforeEach(() => {
  harness = buildCachedDataTestHarness();
  harness.mockSelect.mockReturnValue({
    eq: vi.fn().mockReturnThis(),
    retry: vi.fn().mockReturnThis(),
    maybeSingle: harness.mockMaybeSingle,
  });
});

afterEach(() => {
  resetMockCreateClient();
  vi.restoreAllMocks();
});

it('keeps the normal profile for complete products, redirects and missing products', () => {
  for (const row of [
    null,
    { kind: 'product' as const },
    { kind: 'redirect' as const },
  ]) {
    vi.mocked(cacheLife).mockClear();
    applyPdpCacheLife(row);
    expect(cacheLife).toHaveBeenCalledWith('products');
  }
});
const singleProduct = { id: 'product-123', slug: 'iphone-16' };
const productQueryError = { data: null, error: { message: 'offline' } };
const resolvedPdpSnapshot = (
  product: Record<string, unknown> = singleProduct
) => ({
  data: [
    {
      resolution_status: 'found',
      product_data: {
        categories: {
          id: 'category-123',
          name: 'Smartphones',
          slug: 'smartphones',
        },
        merchant_id: 'merchant-123',
        name: 'iPhone 16',
        price: 910000,
        product_key_specs: null,
        product_offers: [],
        product_variants: [],
        ...product,
      },
    },
  ],
  error: null,
  status: 200,
});
it('shortens both product caches after a gallery failure and recovers on revalidation', async () => {
  vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'bounded');
  try {
    const snapshot = resolvedPdpSnapshot({
      ...singleProduct,
      status: 'active',
      product_variants: [
        {
          id: 'v',
          product_id: singleProduct.id,
          attributes: { color: 'Yellow' },
        },
      ],
    });
    harness.mockRpc.mockResolvedValue(snapshot);
    const url = 'https://cdn.example.test/yellow.avif';
    harness.mockMaybeSingle
      .mockResolvedValueOnce(productQueryError)
      .mockResolvedValueOnce({
        data: { color_images: { Yellow: [url] } },
        error: null,
      });
    vi.mocked(cacheLife).mockClear();
    const first = await getCachedProductLcpHint(
      'merchant-123',
      singleProduct.slug
    );
    expect(first?.id).toBe(singleProduct.id);
    expect(vi.mocked(cacheLife).mock.calls).toEqual([
      [{ stale: 30, revalidate: 30, expire: 600 }],
      [{ stale: 30, revalidate: 30, expire: 600 }],
    ]);
    vi.mocked(cacheLife).mockClear();
    const recovered = await getCachedProductWithDetails(
      'merchant-123',
      singleProduct.slug
    );
    expect(recovered?.product_variants).toMatchObject([{ primary_image: url }]);
    expect(vi.mocked(cacheLife).mock.calls).toEqual([
      ['products'],
      ['products'],
    ]);
    expect(recovered).not.toHaveProperty('mediaIncomplete');
  } finally {
    vi.unstubAllEnvs();
  }
});
