import { describe, expect, it, vi } from 'vitest';

const mockLimit = vi.fn();
const mockQuery = {
  select: vi.fn(),
  eq: vi.fn(),
  is: vi.fn(),
  not: vi.fn(),
  order: vi.fn(),
  limit: mockLimit,
};

mockQuery.select.mockReturnValue(mockQuery);
mockQuery.eq.mockReturnValue(mockQuery);
mockQuery.is.mockReturnValue(mockQuery);
mockQuery.not.mockReturnValue(mockQuery);
mockQuery.order.mockReturnValue(mockQuery);

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: vi.fn(() => ({
    from: vi.fn(() => mockQuery),
  })),
}));

describe('getPlatformBlogSitemapPosts seo_noindex exclusion', () => {
  it('excludes platform blog posts marked seo_noindex=true', async () => {
    mockLimit.mockResolvedValueOnce({
      data: [
        {
          slug: 'indexable-platform-guide',
          published_at: '2026-06-01T00:00:00.000Z',
          updated_at: null,
          seo_noindex: false,
        },
        {
          slug: 'pruned-platform-post',
          published_at: '2026-06-02T00:00:00.000Z',
          updated_at: null,
          seo_noindex: true,
        },
      ],
      error: null,
    });

    const { getPlatformBlogSitemapPosts } = await import('@/lib/platform-blog');
    const posts = await getPlatformBlogSitemapPosts();

    expect(posts).toEqual([
      {
        slug: 'indexable-platform-guide',
        published_at: '2026-06-01T00:00:00.000Z',
        updated_at: null,
        seo_noindex: false,
      },
    ]);
  });
});
