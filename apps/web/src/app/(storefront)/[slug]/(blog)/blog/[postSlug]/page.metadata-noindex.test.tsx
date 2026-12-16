import { beforeEach, describe, expect, it } from 'vitest';
import {
  liveBlogPost,
  mockConnection,
  mockDraftMode,
  mockGetRequestScopedBlogPost,
  resetBlogPostPageMocks,
} from './page.test-utils';

async function generateBlogPostMetadata(postSlug: string) {
  const { generateMetadata } = await import('./page');

  return generateMetadata({
    params: Promise.resolve({
      slug: 'ogabassey.com',
      postSlug,
    }),
  });
}

describe('storefront blog post seo_noindex metadata', () => {
  beforeEach(() => {
    resetBlogPostPageMocks();
  });

  it('renders 200-compatible full metadata with robots noindex,follow when post.seo_noindex is true', async () => {
    mockGetRequestScopedBlogPost.mockResolvedValue({
      ...liveBlogPost,
      post: {
        ...liveBlogPost.post,
        seo_noindex: true,
      },
    });

    const metadata = await generateBlogPostMetadata(
      'apple-studio-display-review'
    );

    expect(metadata.title).toEqual({
      absolute: 'The Great 5K Stall | Ogabassey',
    });
    expect(metadata.alternates?.canonical).toBe(
      'https://ogabassey.com/blog/apple-studio-display-review'
    );
    expect(metadata.robots).toEqual({
      index: false,
      follow: true,
    });
    expect(mockConnection).not.toHaveBeenCalled();
    expect(mockDraftMode).not.toHaveBeenCalled();
  });

  it('preserves index,follow and Discover max-image-preview directives when seo_noindex is false', async () => {
    mockGetRequestScopedBlogPost.mockResolvedValue({
      ...liveBlogPost,
      post: {
        ...liveBlogPost.post,
        seo_noindex: false,
      },
    });

    const metadata = await generateBlogPostMetadata(
      'apple-studio-display-review'
    );

    expect(metadata.robots).toEqual({
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    });
  });

  it('emits robots noindex,follow when merchant.is_published is explicitly false', async () => {
    mockGetRequestScopedBlogPost.mockResolvedValue({
      ...liveBlogPost,
      merchant: {
        ...liveBlogPost.merchant,
        is_published: false,
      },
    });

    const metadata = await generateBlogPostMetadata(
      'apple-studio-display-review'
    );

    expect(metadata.robots).toEqual({
      index: false,
      follow: true,
    });
  });
});
