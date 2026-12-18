import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveStorefrontBlogListingStatus } from '@/lib/storefront-blog-listing-status';
import {
  buildBlogListingIntent,
  parseBlogListingPageParam,
  resolveStorefrontBlogListingHardStatus,
} from './blog-preflight';

vi.mock('@/lib/storefront-blog-listing-status', () => ({
  resolveStorefrontBlogListingStatus: vi.fn(),
}));

const resolveListing = vi.mocked(resolveStorefrontBlogListingStatus);

function checkCategory(path: string, headers?: HeadersInit) {
  const request = new NextRequest(`https://ogabassey.com${path}`, { headers });
  return resolveStorefrontBlogListingHardStatus(
    request,
    request.nextUrl.pathname,
    request.nextUrl.hostname,
    '',
    'ogabassey.com'
  );
}

describe('blog listing preflight intent', () => {
  it('clamps a listing page and retains its category filter', () => {
    expect(parseBlogListingPageParam('999999')).toBe(10_000);
    expect(
      buildBlogListingIntent(
        ['blog'],
        new URLSearchParams('category=phones&page=4')
      )
    ).toEqual({ kind: 'listing-page', category: 'phones', page: 4 });
  });

  it('does not hard-redirect searchable listings or invalid pages', () => {
    expect(
      buildBlogListingIntent(
        ['blog'],
        new URLSearchParams('search=iphone&page=3')
      )
    ).toBeNull();
    expect(parseBlogListingPageParam('0')).toBeNull();
  });
});

describe('clean category documents', () => {
  afterEach(() => {
    resolveListing.mockReset();
  });

  it('sends an HTTP 404 for a missing unpaginated category', async () => {
    resolveListing.mockResolvedValue({ kind: 'notFound' });

    const result = await checkCategory('/blog/category/missing');

    expect(result?.status).toBe(404);
    expect(resolveListing).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: { kind: 'category-page', categorySlug: 'missing', page: 1 },
      })
    );
  });

  it('preserves the original search, page and repeated params on a category path redirect', async () => {
    resolveListing.mockResolvedValue({
      kind: 'redirect',
      redirectPath: '/blog/category/tech-news',
      status: 308,
    });

    const result = await checkCategory(
      '/blog/category/news?page=2&search=Samsung&tag=a&tag=b'
    );

    expect(result?.status).toBe(308);
    expect(result?.headers.get('Location')).toBe(
      'https://ogabassey.com/blog/category/tech-news?page=2&search=Samsung&tag=a&tag=b'
    );
    expect(resolveListing).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: { kind: 'category-page', categorySlug: 'news', page: 1 },
      })
    );
  });

  it('leaves category RSC requests to the App Router', async () => {
    await expect(
      checkCategory('/blog/category/news', { rsc: '1' })
    ).resolves.toBeNull();
    expect(resolveListing).not.toHaveBeenCalled();
  });
});
