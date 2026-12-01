import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockGetPlatformBlogPost = vi.fn();

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    // biome-ignore lint/performance/noImgElement: lightweight test stub for next/image
    <img alt={alt} src={src} />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/components/app-body', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/platform/header', () => ({
  PlatformHeader: () => <header>Header</header>,
}));

vi.mock('@/components/platform/footer', () => ({
  PlatformFooter: () => <footer>Footer</footer>,
}));

vi.mock('@/components/seo/json-ld', () => ({
  JsonLd: () => null,
}));

vi.mock('@/components/ui/safe-html', () => ({
  SafeHtml: ({ html }: { html: string }) => <div data-content={html} />,
}));

vi.mock('./blog-post-view-tracker', () => ({
  BlogPostViewTracker: () => null,
}));

vi.mock('@/lib/platform-blog', () => ({
  PLATFORM_BLOG_CONTEXT: {
    baseUrl: 'https://usebaci.com',
    businessName: 'Baci',
    logoUrl: 'https://usebaci.com/logo.png',
  },
  getPlatformBlogPost: (...args: unknown[]) => mockGetPlatformBlogPost(...args),
}));

import { BlogPostPageContent } from './blog-post-page-content';

describe('BlogPostPageContent', () => {
  it('renders the blog post content and end-of-article onboarding CTA', async () => {
    mockGetPlatformBlogPost.mockResolvedValue({
      id: 'post-1',
      slug: 'how-to-start-an-online-fashion-store-nigeria',
      title: 'How to Start an Online Fashion Store in Nigeria',
      category: 'Playbooks',
      excerpt: 'Launch guide',
      content: '<p>Step 1</p>',
      featured_image_url: null,
      featured_image_alt: null,
      author_name: 'Baci Team',
      author_title: null,
      author_bio: null,
      author_image_url: null,
      published_at: '2026-11-28T00:00:00Z',
      updated_at: '2026-11-28T00:00:00Z',
      created_at: '2026-11-28T00:00:00Z',
      reading_time_minutes: 5,
      tags: ['fashion'],
      keywords: ['online boutique'],
      seo_title: null,
      seo_description: null,
      word_count: 800,
      view_count: 0,
      status: 'published',
      featured_image_width: null,
      featured_image_height: null,
      featured_image_variants: null,
    });

    render(
      await BlogPostPageContent({
        params: Promise.resolve({
          slug: 'how-to-start-an-online-fashion-store-nigeria',
        }),
      })
    );

    expect(
      screen.getByRole('heading', {
        name: 'How to Start an Online Fashion Store in Nigeria',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /preview store now/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /preview your store/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /preview store/i })
    ).toHaveAttribute(
      'href',
      '/onboarding?source=blog&article=how-to-start-an-online-fashion-store-nigeria&category=fashion'
    );
  });
});
