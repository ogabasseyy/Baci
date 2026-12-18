import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRevalidateTag = vi.fn();
const mockRevalidatePath = vi.fn();

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mockRevalidateTag(...args),
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

import { revalidatePlatformBlog } from '@/lib/revalidate-platform-blog';

describe('revalidatePlatformBlog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('revalidates platform blog tags and shared paths', () => {
    revalidatePlatformBlog();

    expect(mockRevalidateTag).toHaveBeenCalledTimes(4);
    expect(mockRevalidateTag).toHaveBeenCalledWith('platform-blog', 'merchant');
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-list',
      'merchant'
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-sitemap',
      'merchant'
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-feed',
      'merchant'
    );
    expect(mockRevalidatePath).toHaveBeenCalledTimes(3);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/blog');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/blog/feed.xml');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/sitemap.xml');
  });

  it('revalidates slug-scoped paths and tag when a single slug is provided', () => {
    revalidatePlatformBlog('platform-launch');

    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-post-platform-launch',
      'merchant'
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith('/blog/platform-launch');
    expect(mockRevalidatePath).toHaveBeenCalledWith(
      '/blog/platform-launch/opengraph-image'
    );
  });

  it('revalidates shared tags and paths once when multiple slugs are provided', () => {
    revalidatePlatformBlog([
      ' Fashion-Store-Guide ',
      'cost-breakdown',
      'fashion-store-guide',
      '   ',
    ]);

    expect(mockRevalidateTag).toHaveBeenCalledTimes(6);
    expect(mockRevalidateTag).toHaveBeenCalledWith('platform-blog', 'merchant');
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-list',
      'merchant'
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-sitemap',
      'merchant'
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-feed',
      'merchant'
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-post-fashion-store-guide',
      'merchant'
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'platform-blog-post-cost-breakdown',
      'merchant'
    );

    expect(mockRevalidatePath).toHaveBeenCalledTimes(7);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/blog');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/blog/feed.xml');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/sitemap.xml');
    expect(mockRevalidatePath).toHaveBeenCalledWith(
      '/blog/fashion-store-guide'
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith(
      '/blog/fashion-store-guide/opengraph-image'
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith('/blog/cost-breakdown');
    expect(mockRevalidatePath).toHaveBeenCalledWith(
      '/blog/cost-breakdown/opengraph-image'
    );
  });
});
