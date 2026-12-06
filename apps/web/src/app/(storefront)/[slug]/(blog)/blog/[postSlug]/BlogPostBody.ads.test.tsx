import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlogPostBody } from './BlogPostBody';

const { mockGetCachedDeadContentLinkSlugs, mockResolveBlogPostContent } =
  vi.hoisted(() => ({
    mockGetCachedDeadContentLinkSlugs: vi.fn(),
    mockResolveBlogPostContent: vi.fn(),
  }));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => (
    <a {...props}>{children}</a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    fill: _fill,
    src,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & {
    alt: string;
    fill?: boolean;
    src: string;
    // biome-ignore lint/performance/noImgElement: test mock for next/image
  }) => <img alt={alt} src={src} {...props} />,
}));

vi.mock('@/components/blog/table-of-contents', () => ({
  TableOfContents: ({
    items,
  }: {
    items?: Array<{ id: string; text: string }>;
  }) => (
    <nav aria-label="Table of contents" data-item-count={items?.length ?? 0}>
      TOC
    </nav>
  ),
}));

vi.mock('@/components/blog/renderer/BlogContentRenderer', () => ({
  BlogContentRenderer: ({
    inArticleAdSlot,
    json,
    renderInArticleAdSlot,
  }: {
    inArticleAdSlot?: ReactNode;
    json: unknown;
    renderInArticleAdSlot?: (slotIndex: number) => ReactNode;
  }) => (
    <div data-testid="blog-json-renderer">
      {JSON.stringify(json)}
      {renderInArticleAdSlot ? renderInArticleAdSlot(0) : inArticleAdSlot}
    </div>
  ),
}));

vi.mock(
  '@/components/storefront/ogabassey/components/deferred-ad-unit',
  () => ({
    DeferredAdUnit: ({
      placementKey,
      slotInstance,
      slotTargeting,
    }: {
      placementKey: string;
      slotInstance?: string;
      slotTargeting?: Record<string, string>;
    }) => (
      <div
        data-placement={placementKey}
        data-slot-instance={slotInstance}
        data-slot-position={slotTargeting?.slot_position ?? ''}
        data-testid="blog-deferred-ad-unit"
      />
    ),
  })
);

vi.mock('./blog-post-content', async () => {
  const actual = await vi.importActual('./blog-post-content');
  return {
    ...actual,
    resolveBlogPostContent: mockResolveBlogPostContent,
  };
});

vi.mock('@/lib/cached-dead-content-links', () => ({
  getCachedDeadContentLinkSlugs: mockGetCachedDeadContentLinkSlugs,
}));

vi.mock('@/lib/cached-content-link-rewrites', () => ({
  getCachedContentLinkRewrites: vi
    .fn()
    .mockResolvedValue({ blogSlugs: {}, productPaths: {} }),
}));

describe('BlogPostBody Ogabassey article ad placements', () => {
  afterEach(() => {
    mockGetCachedDeadContentLinkSlugs.mockReset();
    mockResolveBlogPostContent.mockReset();
  });

  it('renders sticky rail, mid-article, and post-prose ads on Ogabassey blog posts', async () => {
    mockResolveBlogPostContent.mockResolvedValue({
      isJson: true,
      legacyHtml: '',
      renderedContent: { type: 'doc', content: [] },
    });

    render(
      await BlogPostBody({
        basePath: '/ogabassey',
        baseUrl: 'https://ogabassey.com',
        content: { type: 'doc', content: [] },
        merchantSlug: 'ogabassey',
        post: {
          id: 'post-99',
          slug: 'iphone-17-vs-s26',
          tags: null,
          title: 'iPhone 17 vs Galaxy S26',
        },
        relatedProducts: [],
        relatedPosts: [],
      })
    );

    const adUnits = screen.getAllByTestId('blog-deferred-ad-unit');
    expect(adUnits.map((unit) => unit.getAttribute('data-placement'))).toEqual([
      'BLOG_SIDEBAR',
      'BLOG_SIDEBAR',
      'SIDEBAR_HALF_PAGE',
    ]);
    expect(
      adUnits.map((unit) => unit.getAttribute('data-slot-position'))
    ).toEqual(['blog_mid_1', 'blog_end', 'blog_sidebar']);
    const sidebarRail = screen.getByRole('complementary', {
      name: /sponsored sidebar/i,
    });
    expect(sidebarRail).toHaveClass('w-[300px]', 'lg:block');
    expect(sidebarRail.parentElement).toHaveClass(
      'lg:grid-cols-[minmax(0,1fr)_300px]'
    );
  });

  it('renders spaced mid-article ads, SSR table of contents, post-end ad, and sticky rail on HTML blog posts', async () => {
    const htmlWith15ParasAnd3Headings = [
      '<h2>Design and Build</h2>',
      ...Array.from({ length: 5 }, (_, i) => `<p>Paragraph ${i + 1}</p>`),
      '<h2>Camera Performance</h2>',
      ...Array.from({ length: 5 }, (_, i) => `<p>Paragraph ${i + 6}</p>`),
      '<h2>Battery and Verdict</h2>',
      ...Array.from({ length: 5 }, (_, i) => `<p>Paragraph ${i + 11}</p>`),
    ].join('');

    mockResolveBlogPostContent.mockResolvedValue({
      isJson: false,
      legacyHtml: htmlWith15ParasAnd3Headings,
      renderedContent: null,
    });

    render(
      await BlogPostBody({
        basePath: '/ogabassey',
        baseUrl: 'https://ogabassey.com',
        content: htmlWith15ParasAnd3Headings,
        merchantSlug: 'ogabassey',
        post: {
          id: 'post-html-812',
          slug: 'xiaomi-15-ultra-review',
          tags: null,
          title: 'Xiaomi 15 Ultra Review',
        },
        relatedProducts: [],
        relatedPosts: [],
      })
    );

    const toc = screen.getByRole('navigation', { name: /table of contents/i });
    expect(toc).toHaveAttribute('data-item-count', '3');

    const adUnits = screen.getAllByTestId('blog-deferred-ad-unit');
    expect(
      adUnits.map((unit) => unit.getAttribute('data-slot-instance'))
    ).toEqual([
      'blog-post-inline-post-html-812',
      'blog-post-inline-post-html-812-2',
      'blog-post-end-post-html-812',
      'blog-post-rail-post-html-812',
    ]);
  });

  it('never injects Ogabassey GAM ad units into third-party merchant blog posts', async () => {
    mockResolveBlogPostContent.mockResolvedValue({
      isJson: true,
      legacyHtml: '',
      renderedContent: { type: 'doc', content: [] },
    });

    render(
      await BlogPostBody({
        basePath: '/other-merchant',
        baseUrl: 'https://othermerchant.com',
        content: { type: 'doc', content: [] },
        merchantSlug: 'other-merchant',
        post: {
          id: 'post-100',
          slug: 'welcome-post',
          tags: null,
          title: 'Welcome Post',
        },
        relatedProducts: [],
        relatedPosts: [],
      })
    );

    expect(
      screen.queryByTestId('blog-deferred-ad-unit')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: /sponsored sidebar/i })
    ).not.toBeInTheDocument();
  });
});
