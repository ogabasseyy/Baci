import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCachedBlogAuthor = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getCachedBlogAuthor: (...args: unknown[]) => mockGetCachedBlogAuthor(...args),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const { BlogAuthorPageContent } = await import('./blog-author-page-content');

describe('BlogAuthorPageContent unpublished store guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('short-circuits unpublished stores without streaming author posts or JSON-LD', async () => {
    mockGetCachedBlogAuthor.mockResolvedValueOnce({
      merchant: {
        id: 'm-1',
        slug: 'ogabassey',
        business_name: 'Ogabassey',
        is_published: false,
      },
      author: {
        name: 'Bassey John',
        slug: 'bassey-john',
      },
      posts: [],
    });

    const result = await BlogAuthorPageContent({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        authorSlug: 'bassey-john',
      }),
    });

    expect(result).toBeNull();
  });
});
