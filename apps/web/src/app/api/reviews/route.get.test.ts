import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({ get: vi.fn() }),
}));

vi.mock('@/lib/api-auth', () => ({
  hasPermission: vi.fn(() => true),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: vi.fn(),
  toUserAccess: vi.fn(() => ({})),
}));

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';

function buildReviewsGetSupabase({
  user = null,
  reviews = [],
  count = 0,
  statsData = [],
}: {
  user?: { id: string } | null;
  reviews?: unknown[];
  count?: number;
  statsData?: unknown[];
} = {}) {
  const selectCalls: { columns: string; options: unknown }[] = [];
  const eqCalls: [string, unknown][] = [];
  const reviewsBuilder = {
    select: vi.fn((columns: string, options: unknown) => {
      selectCalls.push({ columns, options });
      return reviewsBuilder;
    }),
    eq: vi.fn((col: string, val: unknown) => {
      eqCalls.push([col, val]);
      return reviewsBuilder;
    }),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({
      data: reviews,
      error: null,
      count,
    }),
  };

  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: null,
      }),
    },
    from: vi.fn((table: string) => {
      if (table !== 'product_reviews') {
        throw new Error(`Unexpected table: ${table}`);
      }
      return reviewsBuilder;
    }),
    rpc: vi.fn().mockResolvedValue({ data: statsData }),
    _selectCalls: selectCalls,
    _eqCalls: eqCalls,
  };
}

describe('GET /api/reviews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated public calls missing productId or filtering by customerEmail', async () => {
    const noProduct = await GET(
      new NextRequest('http://localhost/api/reviews')
    );
    expect(noProduct.status).toBe(400);

    const emailFilter = await GET(
      new NextRequest(
        `http://localhost/api/reviews?productId=${PRODUCT_ID}&customerEmail=a@b.com`
      )
    );
    expect(emailFilter.status).toBe(400);
  });

  it('supports product_id, normalized stats, offset, and hasMore on stateless public client', async () => {
    const supabase = buildReviewsGetSupabase({
      reviews: [{ id: 'r1' }],
      count: 15,
      statsData: [
        {
          average_rating: 4.5,
          review_count: 15,
          rating_distribution: { '5': 10, '4': 3, '3': 2, '2': 0, '1': 0 },
        },
      ],
    });
    const publicSupabaseMod = await import('@/lib/supabase/public');
    const serverSupabaseMod = await import('@/lib/supabase/server');
    vi.mocked(publicSupabaseMod.createPublicClient).mockReturnValue(
      supabase as unknown as never
    );

    const res = await GET(
      new NextRequest(
        `http://localhost/api/reviews?product_id=${PRODUCT_ID}&sort=highest&limit=10&offset=0`
      )
    );

    expect(res.status).toBe(200);
    expect(publicSupabaseMod.createPublicClient).toHaveBeenCalledWith({
      clientInfo: 'baci-web-public-reviews',
    });
    expect(serverSupabaseMod.createClient).not.toHaveBeenCalled();
    expect(supabase._eqCalls).toEqual([
      ['product_id', PRODUCT_ID],
      ['status', 'approved'],
    ]);
    expect(supabase._selectCalls[0]?.columns).not.toContain('customer_email');
    expect(supabase._selectCalls[0]?.columns).not.toContain('order_id');
    expect(supabase._selectCalls[0]?.columns).not.toMatch(
      /(^|[,\s])\*($|[,\s])/
    );

    const body = await res.json();
    expect(body.stats).toMatchObject({
      averageRating: 4.5,
      reviewCount: 15,
      distribution: { '5': 10, '4': 3, '3': 2, '2': 0, '1': 0 },
      average_rating: 4.5,
      review_count: 15,
    });
    expect(body.pagination).toMatchObject({
      limit: 10,
      offset: 0,
      total: 15,
      hasMore: true,
    });
  });

  it('keeps merchant-scoped review lists authenticated with dashboard fields', async () => {
    const supabase = buildReviewsGetSupabase({ user: { id: 'user-1' } });
    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue(
      supabase as unknown as never
    );
    const merchantContextMod = await import(
      '@/lib/get-merchant-for-api-request'
    );
    vi.mocked(merchantContextMod.getMerchantForApiRequest).mockResolvedValue({
      merchantId: MERCHANT_ID,
      role: 'owner',
      permissions: [],
    } as never);
    const apiAuthMod = await import('@/lib/api-auth');

    const res = await GET(
      new NextRequest(
        `http://localhost/api/reviews?merchantId=${MERCHANT_ID}&status=approved`
      )
    );

    expect(res.status).toBe(200);
    expect(supabase.auth.getUser).toHaveBeenCalled();
    expect(apiAuthMod.hasPermission).toHaveBeenCalled();
    expect(supabase._selectCalls[0]?.columns).toContain('customer_email');
    expect(supabase._selectCalls[0]?.columns).toContain('order_id');
  });
});
