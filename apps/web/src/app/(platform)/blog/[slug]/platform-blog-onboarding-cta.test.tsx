import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildBlogOnboardingHref,
  inferOnboardingCategoryFromPost,
  PlatformBlogOnboardingCta,
} from './platform-blog-onboarding-cta';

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

describe('PlatformBlogOnboardingCta', () => {
  it('builds an onboarding deep-link with source, article, and inferred category', () => {
    const post = {
      slug: 'how-to-start-an-online-fashion-store-nigeria',
      title: 'How to Start an Online Fashion Store in Nigeria',
      category: 'Playbooks',
      tags: ['fashion', 'lagos'],
      keywords: ['online boutique'],
    };

    expect(inferOnboardingCategoryFromPost(post)).toBe('fashion');
    expect(buildBlogOnboardingHref(post)).toBe(
      '/onboarding?source=blog&article=how-to-start-an-online-fashion-store-nigeria&category=fashion'
    );
    expect(
      inferOnboardingCategoryFromPost({
        slug: 'selling-handmade-crafts-online-nigeria',
        title: 'How to Sell Handmade Crafts Online',
        category: 'Playbooks',
        tags: ['artisan'],
        keywords: ['crafts'],
      })
    ).toBe('handmade');
  });

  it('omits category when the post is a general platform comparison', () => {
    const post = {
      slug: 'baci-vs-shopify-nigeria',
      title: 'Baci vs Shopify for a Nigeria-Based Store',
      category: 'Comparisons',
      tags: ['ecommerce'],
      keywords: ['shopify alternatives'],
    };

    expect(inferOnboardingCategoryFromPost(post)).toBeNull();
    expect(buildBlogOnboardingHref(post)).toBe(
      '/onboarding?source=blog&article=baci-vs-shopify-nigeria'
    );
  });

  it('renders an accessible CTA link pointing to /onboarding', () => {
    render(
      <PlatformBlogOnboardingCta
        post={{
          slug: 'whatsapp-sellers-online-store',
          title: 'When a WhatsApp Seller Needs an Online Store',
          category: 'Workflows',
          tags: ['whatsapp'],
          keywords: ['online store'],
        }}
      />
    );

    const link = screen.getByRole('link', { name: /preview your store/i });
    expect(link).toHaveAttribute(
      'href',
      '/onboarding?source=blog&article=whatsapp-sellers-online-store'
    );
  });
});
