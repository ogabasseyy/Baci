import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  BLOG_POST_RELATED_CARD_IMAGE_HEIGHT,
  BLOG_POST_RELATED_CARD_IMAGE_SIZES,
  BLOG_POST_RELATED_CARD_IMAGE_WIDTH,
} from '@/components/storefront/ogabassey/config/blog-media';
import { BlogRelatedArticles } from './BlogRelatedArticles';

// Restore real next/image getImageProps so CdnFormatImage emits the actual
// <picture> (<source type="image/avif"> + jpeg <img> fallback) and bounded srcSet.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a
      data-prefetch={prefetch !== undefined ? String(prefetch) : undefined}
      href={href}
    >
      {children}
    </a>
  ),
}));

describe('BlogRelatedArticles', () => {
  it('renders capped AVIF picture tiers, explicit 16:9 dimensions, and non-prefetching links for CDN cards', () => {
    const { container } = render(
      <BlogRelatedArticles
        basePath="/ogabassey"
        locale="en-US"
        posts={[
          {
            id: 'related-1',
            slug: 'pixel-10-review',
            title: 'Pixel 10 Review',
            category: 'Reviews',
            featured_image_url:
              'https://cdn.ogabassey.com/core-assets/blog/pixel-10.jpg',
            published_at: '2026-04-02T00:00:00.000Z',
            reading_time_minutes: 6,
          },
        ]}
      />
    );

    const link = screen.getByRole('link', { name: /Pixel 10 Review/i });
    expect(link).toHaveAttribute('href', '/ogabassey/blog/pixel-10-review');
    expect(link).toHaveAttribute('data-prefetch', 'false');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Related Articles' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'Pixel 10 Review' })
    ).toBeInTheDocument();
    expect(screen.getByText('Reviews')).toBeInTheDocument();
    expect(screen.getByText('6 min read')).toBeInTheDocument();

    const avifSource = container.querySelector(
      'picture source[type="image/avif"]'
    );
    expect(avifSource).not.toBeNull();
    expect(avifSource).toHaveAttribute(
      'sizes',
      BLOG_POST_RELATED_CARD_IMAGE_SIZES
    );
    expect(avifSource).toHaveAttribute(
      'width',
      String(BLOG_POST_RELATED_CARD_IMAGE_WIDTH)
    );
    expect(avifSource).toHaveAttribute(
      'height',
      String(BLOG_POST_RELATED_CARD_IMAGE_HEIGHT)
    );
    const avifSrcSet = avifSource?.getAttribute('srcset') ?? '';
    expect(avifSrcSet).toContain('format=avif');
    expect(avifSrcSet).toContain('quality=35');
    expect(avifSrcSet).toContain('384w');
    expect(avifSrcSet).toContain('640w');
    expect(avifSrcSet).toContain('750w');
    expect(avifSrcSet).not.toMatch(
      /\b(?:256|828|1080|1200|1440|1920|2048|3840)w\b/
    );
    expect(avifSrcSet).not.toContain('format=auto');
    expect(avifSrcSet).not.toContain('format=jpeg');

    const img = screen.getByRole('img', { name: 'Pixel 10 Review' });
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('fetchpriority', 'low');
    expect(img).toHaveAttribute(
      'width',
      String(BLOG_POST_RELATED_CARD_IMAGE_WIDTH)
    );
    expect(img).toHaveAttribute(
      'height',
      String(BLOG_POST_RELATED_CARD_IMAGE_HEIGHT)
    );
    expect(img).toHaveClass('h-full', 'w-full', 'object-cover');
    expect(img.style.position).not.toBe('absolute');
    expect(img.getAttribute('src')).toContain(
      'width=750,quality=35,format=jpeg'
    );
    expect(img.getAttribute('srcset')).toContain('format=jpeg');
    expect(img.getAttribute('srcset')).not.toMatch(
      /\b(?:256|828|1080|1200|1440|1920|2048|3840)w\b/
    );
  });

  it('renders a capped plain img without an AVIF source for non-CDN images', () => {
    const { container } = render(
      <BlogRelatedArticles
        basePath=""
        posts={[
          {
            id: 'related-2',
            slug: 'external-cover',
            title: 'External Cover',
            featured_image_url: 'https://example.com/related.jpg',
          },
        ]}
      />
    );

    expect(container.querySelector('picture')).toBeNull();
    const img = screen.getByRole('img', { name: 'External Cover' });
    expect(img).toHaveAttribute(
      'width',
      String(BLOG_POST_RELATED_CARD_IMAGE_WIDTH)
    );
    expect(img).toHaveAttribute(
      'height',
      String(BLOG_POST_RELATED_CARD_IMAGE_HEIGHT)
    );
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('fetchpriority', 'low');
    expect(img.getAttribute('src')).toBe(
      'https://example.com/related.jpg?w=750&q=35'
    );
    expect(img.getAttribute('srcset')).toBe(
      'https://example.com/related.jpg?w=384&q=35 384w, https://example.com/related.jpg?w=640&q=35 640w, https://example.com/related.jpg?w=750&q=35 750w'
    );
  });

  it('omits the section when posts is empty and skips media when featured_image_url is absent', () => {
    const { container, rerender } = render(
      <BlogRelatedArticles basePath="" posts={[]} />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <BlogRelatedArticles
        basePath=""
        posts={[
          {
            id: 'related-3',
            slug: 'imageless-post',
            title: 'Imageless Post',
            featured_image_url: null,
          },
        ]}
      />
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Imageless Post')).toBeInTheDocument();
  });
});
