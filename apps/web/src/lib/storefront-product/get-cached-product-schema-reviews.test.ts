import { beforeEach, describe, expect, it, vi } from 'vitest';
import { merchantZoneSchemaWarming } from './run-merchant-zone-schema-lookup';

const { mockCacheLife, mockCacheTag, mockGetPublicSupabaseClient } = vi.hoisted(
  () => ({
    mockCacheLife: vi.fn(),
    mockCacheTag: vi.fn(),
    mockGetPublicSupabaseClient: vi.fn(),
  })
);

vi.mock('next/cache', () => ({
  cacheLife: (...args: unknown[]) => mockCacheLife(...args),
  cacheTag: (...args: unknown[]) => mockCacheTag(...args),
}));

vi.mock('@/lib/public-supabase-client', () => ({
  getPublicSupabaseClient: (...args: unknown[]) =>
    mockGetPublicSupabaseClient(...args),
}));

import { getCachedProductSchemaReviews } from './get-cached-product-schema-reviews';

interface MockReviewRow {
  id: string;
  rating: number | string | null;
  customer_name?: string | null;
  title?: string | null;
  body?: string | null;
  created_at?: string | null;
}

function buildMockReviewsClient(options: {
  rows?: MockReviewRow[];
  error?: Error | null;
  onSelect?: (columns: string, selectOptions?: unknown) => void;
  onFilters?: (filters: [string, unknown][]) => void;
}) {
  const filters: [string, unknown][] = [];
  const builder = {
    select: (columns: string, selectOptions?: unknown) => {
      options.onSelect?.(columns, selectOptions);
      return builder;
    },
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return builder;
    },
    order: () => builder,
    range: async (start: number, end: number) => {
      options.onFilters?.(filters);
      if (options.error) {
        return { data: null, error: options.error };
      }
      const allRows = options.rows ?? [];
      return {
        data: allRows.slice(start, end + 1),
        error: null,
      };
    },
  };
  return {
    from: vi.fn((table: string) => {
      expect(table).toBe('product_reviews');
      return builder;
    }),
  };
}

describe('getCachedProductSchemaReviews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    merchantZoneSchemaWarming.resetForTests();
  });

  it('queries approved product_reviews via anon client without selecting customer_email and computes exact rating + top 5 reviews', async () => {
    const selectedCalls: [string, unknown][] = [];
    const appliedFilters: [string, unknown][] = [];
    mockGetPublicSupabaseClient.mockReturnValue(
      buildMockReviewsClient({
        onSelect: (cols, opts) => selectedCalls.push([cols, opts]),
        onFilters: (filters) => appliedFilters.push(...filters),
        rows: [
          {
            id: 'r-1',
            rating: 5,
            customer_name: '<b>Chinedu Okafor</b>',
            title: 'Clean device',
            body: '<p>Battery health was 98% and Face ID works perfectly.</p>',
            created_at: '2026-08-14T11:23:00.000Z',
          },
          {
            id: 'r-2',
            rating: 4,
            customer_name: '   ',
            title: 'Fast Lagos delivery',
            body: null,
            created_at: null,
          },
          {
            id: 'r-3',
            rating: 5,
            customer_name: 'Amina',
            title: null,
            body: '   ',
            created_at: '2026-08-05T08:00:00.000Z',
          },
        ],
      })
    );

    const result = await getCachedProductSchemaReviews({
      merchantId: 'merchant-ogabassey',
      productId: 'prod-iphone-13',
    });

    expect(mockCacheLife).toHaveBeenCalledWith('products');
    expect(mockCacheTag).toHaveBeenCalledWith(
      'reviews',
      'reviews-merchant-ogabassey',
      'reviews-prod-iphone-13',
      'rating-stats-prod-iphone-13',
      'products-merchant-ogabassey',
      'product-prod-iphone-13'
    );
    expect(selectedCalls[0]?.[0]).not.toContain('*');
    expect(selectedCalls[0]?.[0]).not.toContain('customer_email');
    expect(selectedCalls[0]?.[1]).toBeUndefined();
    expect(appliedFilters).toEqual([
      ['merchant_id', 'merchant-ogabassey'],
      ['product_id', 'prod-iphone-13'],
      ['status', 'approved'],
    ]);

    // Star-only review r-3 counts toward aggregate (14 / 3 = 4.7) without emitting empty reviewBody;
    // text-bearing review r-2 with null created_at is retained with empty datePublished
    expect(result).toEqual({
      rating: 4.7,
      reviewCount: 3,
      reviews: [
        {
          author: 'Chinedu Okafor',
          datePublished: '2026-08-14',
          reviewBody: 'Battery health was 98% and Face ID works perfectly.',
          reviewRating: 5,
        },
        {
          author: 'Anonymous',
          datePublished: '',
          reviewBody: 'Fast Lagos delivery',
          reviewRating: 4,
        },
      ],
    });
  });

  it('returns zero reviewCount and null rating when no approved reviews exist', async () => {
    mockGetPublicSupabaseClient.mockReturnValue(
      buildMockReviewsClient({ rows: [] })
    );

    const result = await getCachedProductSchemaReviews({
      merchantId: 'merchant-1',
      productId: 'prod-no-reviews',
    });

    expect(result).toEqual({
      rating: null,
      reviewCount: 0,
      reviews: [],
    });
  });

  it('paginates beyond 500 approved reviews and caps total fetched pages at 10 (5,000 rows max)', async () => {
    const manyRows: MockReviewRow[] = Array.from(
      { length: 5_600 },
      (_, idx) => ({
        id: `rev-${idx}`,
        rating: idx % 2 === 0 ? 5 : 4,
        customer_name: `Buyer ${idx}`,
        body: `Verified purchase review #${idx} with clear camera feedback.`,
        created_at: '2026-09-01T12:00:00.000Z',
      })
    );
    mockGetPublicSupabaseClient.mockReturnValue(
      buildMockReviewsClient({ rows: manyRows })
    );

    const result = await getCachedProductSchemaReviews({
      merchantId: 'merchant-1',
      productId: 'prod-popular',
    });

    expect(result?.reviewCount).toBe(5_000);
    expect(result?.rating).toBe(4.5);
    expect(result?.reviews).toHaveLength(5);
  });

  it('fails open to undefined when the database query errors so failures are never cached', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockGetPublicSupabaseClient.mockReturnValue(
      buildMockReviewsClient({
        error: new Error('PostgREST connection timeout'),
      })
    );

    const result = await getCachedProductSchemaReviews({
      merchantId: 'merchant-1',
      productId: 'prod-err',
    });

    expect(result).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      'Failed to resolve cached product schema reviews',
      expect.objectContaining({
        merchantId: 'merchant-1',
        productId: 'prod-err',
      })
    );
    warnSpy.mockRestore();
  });
});
