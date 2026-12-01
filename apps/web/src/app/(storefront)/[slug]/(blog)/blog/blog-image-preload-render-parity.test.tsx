// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BLOG_HERO_IMAGE_QUALITY,
  BLOG_POST_HERO_IMAGE_HEIGHT,
  BLOG_POST_HERO_IMAGE_SIZES,
  BLOG_POST_HERO_IMAGE_WIDTH,
  BLOG_POST_HERO_MAX_SRCSET_WIDTH,
  BLOG_POST_HERO_MIN_SRCSET_WIDTH,
} from '@/components/storefront/ogabassey/config/blog-media';

vi.mock('server-only', () => ({}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// Restore the REAL next/image getImageProps (the global vitest.setup mocks
// next/image with only a `default` export) so both the rendered <picture> and
// the preload hint build their srcSets through the identical production path.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

const preloadMock = vi.hoisted(() => vi.fn());

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    preconnect: vi.fn(),
    prefetchDNS: vi.fn(),
    preload: preloadMock,
  };
});

import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { BlogFeaturedStory } from '@/components/storefront/ogabassey/pages/blog-featured-story';
import type { BlogPostData } from '@/templates/registry';
import { preloadOgabasseyBlogPostHeroResources } from './[postSlug]/blog-post-hero-resource-hints';
import { BlogPostShell } from './[postSlug]/blog-post-shell';
import { preloadBlogListingFeaturedImage } from './blog-listing-featured-image-preload';
import { BlogListingOgabasseyLcpHero } from './blog-listing-ogabassey-lcp-hero';

const CDN_BLOG_IMAGE =
  'https://cdn.ogabassey.com/core-assets/blog/post/hero.jpg';

const FEATURED_STORY_POST: BlogPostData = {
  author_name: 'Ogabassey Team',
  category: 'Tech News',
  excerpt: 'Featured story summary.',
  featured_image_url: CDN_BLOG_IMAGE,
  id: 'post-1',
  published_at: '2026-03-28T10:00:00.000Z',
  reading_time_minutes: 4,
  slug: 'featured-listing-post',
  title: 'Featured listing post',
};

/** Case-insensitive extraction of the AVIF `<source>`'s srcset from markup. */
function extractAvifSourceSrcSet(markup: string): string {
  const match = markup.match(
    /<source[^>]*type="image\/avif"[^>]*\ssrcset="([^"]*)"/i
  );
  // React may serialize the attributes in either order — try the reverse too.
  if (match?.[1]) {
    return match[1];
  }
  const reverse = markup.match(
    /<source[^>]*\ssrcset="([^"]*)"[^>]*type="image\/avif"/i
  );
  return reverse?.[1] ?? '';
}

function getPreloadedAvifSrcSet(): { srcSet: string; type?: string } {
  expect(preloadMock).toHaveBeenCalledTimes(1);
  const [, options] = preloadMock.mock.calls[0] as [
    string,
    { imageSrcSet?: string; type?: string },
  ];
  return { srcSet: options.imageSrcSet ?? '', type: options.type };
}

function expectNoPoisonableFormats(...srcSets: string[]): void {
  for (const srcSet of srcSets) {
    expect(srcSet).not.toContain('format=auto');
    expect(srcSet).not.toContain('format=jpeg');
    expect(srcSet).not.toContain('format=png');
  }
}

function expectBoundedSrcSet(
  srcSet: string,
  minWidth: number,
  maxWidth: number
): void {
  const widths = Array.from(srcSet.matchAll(/\s(\d+)w(?:,|$)/g), (match) =>
    Number.parseInt(match[1], 10)
  );
  expect(widths.length).toBeGreaterThanOrEqual(4);
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(minWidth);
  expect(Math.max(...widths)).toBeLessThanOrEqual(maxWidth);
  expect(srcSet).toContain(`${maxWidth}w`);
  expect(srcSet).not.toMatch(/\b(?:32|256|2048|3840)w\b/);
  if (maxWidth < 1440) {
    expect(srcSet).not.toMatch(/\b(?:1440|1920)w\b/);
  }
}

describe('OgaBassey blog image preload-vs-render parity', () => {
  beforeEach(() => {
    preloadMock.mockClear();
  });

  it('featured story renders and preloads a byte-identical AVIF srcSet', () => {
    // RENDER side: what the listing featured-story <picture> paints for AVIF.
    const markup = renderToStaticMarkup(
      <BlogFeaturedStory
        basePath="https://ogabassey.com"
        featuredPost={FEATURED_STORY_POST}
        imageSrc={CDN_BLOG_IMAGE}
        publishedDateLabel="Mar 28, 2026"
      />
    );
    const renderedAvifSrcSet = extractAvifSourceSrcSet(markup);

    // PRELOAD side: the resource hint the listing shell emits for the same image.
    preloadBlogListingFeaturedImage(CDN_BLOG_IMAGE);
    const { srcSet: preloadedAvifSrcSet, type } = getPreloadedAvifSrcSet();

    expect(renderedAvifSrcSet).not.toBe('');
    expect(renderedAvifSrcSet).toContain('format=avif');
    expect(type).toBe('image/avif');
    expect(preloadedAvifSrcSet).toBe(renderedAvifSrcSet);
    expectBoundedSrcSet(renderedAvifSrcSet, 384, 1920);
    expectNoPoisonableFormats(renderedAvifSrcSet, preloadedAvifSrcSet);
  });

  it('blog post hero renders and preloads a bounded byte-identical AVIF srcSet', () => {
    // RENDER side: what the blog post hero <picture> paints for AVIF. Rendered
    // without the `preload` prop so only the resource-hint module's preload is
    // captured — the <source> srcSet is independent of the preload hint.
    const markup = renderToStaticMarkup(
      <CdnFormatImage
        alt=""
        className="h-full w-full object-cover"
        height={BLOG_POST_HERO_IMAGE_HEIGHT}
        maxSrcSetWidth={BLOG_POST_HERO_MAX_SRCSET_WIDTH}
        minSrcSetWidth={BLOG_POST_HERO_MIN_SRCSET_WIDTH}
        quality={BLOG_HERO_IMAGE_QUALITY}
        sizes={BLOG_POST_HERO_IMAGE_SIZES}
        src={CDN_BLOG_IMAGE}
        width={BLOG_POST_HERO_IMAGE_WIDTH}
      />
    );
    const renderedAvifSrcSet = extractAvifSourceSrcSet(markup);

    const shellMarkup = renderToStaticMarkup(
      <BlogPostShell
        blogHref="/blog"
        header={{ title: 'Featured post' }}
        hero={{ alt: 'Featured post hero', src: CDN_BLOG_IMAGE }}
      >
        <p>Body</p>
      </BlogPostShell>
    );
    const shellAvifSrcSet = extractAvifSourceSrcSet(shellMarkup);
    const { srcSet: shellPreloadedAvifSrcSet } = getPreloadedAvifSrcSet();
    preloadMock.mockClear();

    // PRELOAD side: the resource hint the static blog-post shell emits.
    preloadOgabasseyBlogPostHeroResources(CDN_BLOG_IMAGE);
    const { srcSet: preloadedAvifSrcSet, type } = getPreloadedAvifSrcSet();

    expect(renderedAvifSrcSet).not.toBe('');
    expect(renderedAvifSrcSet).toContain('format=avif');
    expect(type).toBe('image/avif');
    expect(preloadedAvifSrcSet).toBe(renderedAvifSrcSet);
    expect(shellAvifSrcSet).toBe(renderedAvifSrcSet);
    expect(shellPreloadedAvifSrcSet).toBe(renderedAvifSrcSet);
    expectBoundedSrcSet(
      renderedAvifSrcSet,
      BLOG_POST_HERO_MIN_SRCSET_WIDTH,
      BLOG_POST_HERO_MAX_SRCSET_WIDTH
    );
    expectNoPoisonableFormats(renderedAvifSrcSet, preloadedAvifSrcSet);
  });

  it('committed LCP hero component renders and preloads a byte-identical AVIF srcSet in initial HTML', () => {
    const markup = renderToStaticMarkup(<BlogListingOgabasseyLcpHero />);
    const renderedAvifSrcSet = extractAvifSourceSrcSet(markup);
    const { srcSet: preloadedAvifSrcSet, type } = getPreloadedAvifSrcSet();

    expect(renderedAvifSrcSet).not.toBe('');
    expect(renderedAvifSrcSet).toContain('format=avif');
    expect(type).toBe('image/avif');
    expect(preloadedAvifSrcSet).toBe(renderedAvifSrcSet);
    expectBoundedSrcSet(renderedAvifSrcSet, 384, 1920);
    expectNoPoisonableFormats(renderedAvifSrcSet, preloadedAvifSrcSet);
  });
});
