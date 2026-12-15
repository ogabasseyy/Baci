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
  cap?: number;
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
        data: allRows.slice(
          start,
          Math.min(options.cap ?? Number.POSITIVE_INFINITY, end + 1)
        ),
        count: allRows.length,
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
    expect(selectedCalls[0]?.[1]).toEqual({ count: 'exact' });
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

  it('samples text beyond row 500 in one snapshot and suppresses a server-capped result', async () => {
    const rows = Array.from({ length: 501 }, (_, i) => ({
      id: String(i),
      rating: 5,
      body: i === 500 ? 'Helpful review' : null,
    }));
    const client = buildMockReviewsClient({ rows });
    mockGetPublicSupabaseClient.mockReturnValue(client);
    const result = await getCachedProductSchemaReviews({
      merchantId: 'm',
      productId: 'p',
    });
    expect(result?.reviews[0]?.reviewBody).toBe('Helpful review');
    expect(client.from).toHaveBeenCalledTimes(1);
    mockGetPublicSupabaseClient.mockReturnValue(
      buildMockReviewsClient({ rows, cap: 500 })
    );
    expect(
      await getCachedProductSchemaReviews({
        merchantId: 'm',
        productId: 'other',
      })
    ).toEqual({ reviewCount: 0, rating: null, reviews: [] });
  });
  it('publishes exact 5,000 approved reviews from a complete snapshot and omits truncated biased aggregates when 5,001+ reviews exist', async () => {
    const exactFiveThousand: MockReviewRow[] = Array.from(
      { length: 5_000 },
      (_, idx) => ({
        id: `rev-${idx}`,
        rating: idx % 2 === 0 ? 5 : 4,
        customer_name: `Buyer ${idx}`,
        body: `Verified purchase review #${idx} with clear camera feedback.`,
        created_at: '2026-09-01T12:00:00.000Z',
      })
    );
    mockGetPublicSupabaseClient.mockReturnValue(
      buildMockReviewsClient({ rows: exactFiveThousand })
    );

    const exactResult = await getCachedProductSchemaReviews({
      merchantId: 'merchant-1',
      productId: 'prod-exact-5000',
    });

    expect(exactResult?.reviewCount).toBe(5_000);
    expect(exactResult?.rating).toBe(4.5);
    expect(exactResult?.reviews).toHaveLength(5);

    const overflowRows: MockReviewRow[] = [
      ...exactFiveThousand,
      {
        id: 'rev-5000',
        rating: 1,
        customer_name: 'Tail Buyer',
        body: 'Overflow tail review beyond 5,000-row budget.',
        created_at: '2026-09-01T12:00:00.000Z',
      },
    ];
    mockGetPublicSupabaseClient.mockReturnValue(
      buildMockReviewsClient({ rows: overflowRows })
    );

    const overflowResult = await getCachedProductSchemaReviews({
      merchantId: 'merchant-1',
      productId: 'prod-overflow-5001',
    });

    expect(overflowResult).toEqual({
      rating: null,
      reviewCount: 0,
      reviews: [],
    });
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
