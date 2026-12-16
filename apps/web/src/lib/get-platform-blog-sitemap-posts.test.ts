import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCacheLife = vi.fn();
const mockCacheTag = vi.fn();
const mockCreatePublicClient = vi.fn();
const mockLimit = vi.fn();
const mockFrom = vi.fn();

const mockQuery = {
  eq: vi.fn(() => mockQuery),
  is: vi.fn(() => mockQuery),
  limit: (...args: unknown[]) => mockLimit(...args),
  not: vi.fn(() => mockQuery),
  order: vi.fn(() => mockQuery),
  select: vi.fn(() => mockQuery),
};

vi.mock('next/cache', () => ({
  cacheLife: (...args: unknown[]) => mockCacheLife(...args),
  cacheTag: (...args: unknown[]) => mockCacheTag(...args),
}));

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: (...args: unknown[]) => mockCreatePublicClient(...args),
}));

import { getPlatformBlogSitemapPosts } from './get-platform-blog-sitemap-posts';
import {
  PLATFORM_BLOG_CACHE_TAG,
  PLATFORM_BLOG_SITEMAP_CACHE_TAG,
} from './platform-blog';

describe('getPlatformBlogSitemapPosts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockReturnValue(mockQuery);
    mockCreatePublicClient.mockReturnValue({ from: mockFrom });
  });

  it('fetches lean sitemap fields with sitemap cache tags and excludes seo_noindex posts', async () => {
    mockLimit.mockResolvedValueOnce({
      data: [
        {
          slug: 'platform-launch',
          published_at: '2026-05-16T00:00:00.000Z',
          updated_at: null,
        },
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

    const result = await getPlatformBlogSitemapPosts();

    expect(result).toEqual([
      {
        slug: 'platform-launch',
        published_at: '2026-05-16T00:00:00.000Z',
        updated_at: null,
      },
      {
        slug: 'indexable-platform-guide',
        published_at: '2026-06-01T00:00:00.000Z',
        updated_at: null,
        seo_noindex: false,
      },
    ]);
    expect(mockQuery.select).toHaveBeenCalledWith(
      'slug, published_at, updated_at, seo_noindex'
    );
    expect(mockQuery.eq).toHaveBeenCalledWith('is_platform_post', true);
    expect(mockQuery.is).toHaveBeenCalledWith('merchant_id', null);
    expect(mockQuery.eq).toHaveBeenCalledWith('status', 'published');
    expect(mockQuery.not).toHaveBeenCalledWith('published_at', 'is', null);
    expect(mockCacheTag).toHaveBeenCalledWith(
      PLATFORM_BLOG_CACHE_TAG,
      PLATFORM_BLOG_SITEMAP_CACHE_TAG
    );
  });

  it('throws when the sitemap query errors so failed loads are not cached empty', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mockLimit.mockResolvedValueOnce({
      data: null,
      error: { message: 'db timeout' },
    });

    await expect(getPlatformBlogSitemapPosts()).rejects.toEqual({
      message: 'db timeout',
    });
    consoleErrorSpy.mockRestore();
  });
});
