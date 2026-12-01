import { describe, expect, it } from 'vitest';
import { buildBlogOnboardingHref } from './build-blog-onboarding-href';

describe('buildBlogOnboardingHref', () => {
  it('includes source, article, and inferred vertical category for vertical playbooks', () => {
    expect(
      buildBlogOnboardingHref({
        slug: 'how-to-start-an-online-fashion-store-nigeria',
        title: 'How to Start an Online Fashion Store in Nigeria',
        category: 'Playbooks',
        tags: ['fashion', 'lagos'],
        keywords: ['online boutique'],
      })
    ).toBe(
      '/onboarding?source=blog&article=how-to-start-an-online-fashion-store-nigeria&category=fashion'
    );

    expect(
      buildBlogOnboardingHref({
        slug: 'selling-handmade-crafts-online-nigeria',
        title: 'How to Sell Handmade Crafts Online',
        category: 'Playbooks',
        tags: ['artisan'],
        keywords: ['crafts'],
      })
    ).toBe(
      '/onboarding?source=blog&article=selling-handmade-crafts-online-nigeria&category=handmade'
    );
  });

  it('omits category for general platform comparisons', () => {
    expect(
      buildBlogOnboardingHref({
        slug: 'baci-vs-shopify-nigeria',
        title: 'Baci vs Shopify for a Nigeria-Based Store',
        category: 'Comparisons',
        tags: ['ecommerce'],
        keywords: ['shopify alternatives'],
      })
    ).toBe('/onboarding?source=blog&article=baci-vs-shopify-nigeria');

    expect(
      buildBlogOnboardingHref({
        slug: 'how-to-start-an-online-store-from-home',
        title: 'How to Start an Online Store from Home',
        category: 'Guides',
        tags: ['beginners'],
        keywords: ['start from home'],
      })
    ).toBe(
      '/onboarding?source=blog&article=how-to-start-an-online-store-from-home'
    );
  });

  it('appends a trimmed store name when at least 2 characters are provided', () => {
    expect(
      buildBlogOnboardingHref(
        {
          slug: 'how-to-start-an-online-fashion-store-nigeria',
          title: 'How to Start an Online Fashion Store in Nigeria',
          category: 'Playbooks',
          tags: ['fashion'],
          keywords: [],
        },
        '  Lagos Threads  '
      )
    ).toBe(
      '/onboarding?source=blog&article=how-to-start-an-online-fashion-store-nigeria&category=fashion&name=Lagos+Threads'
    );

    expect(
      buildBlogOnboardingHref(
        {
          slug: 'baci-vs-shopify-nigeria',
          title: 'Baci vs Shopify',
          category: 'Comparisons',
          tags: [],
          keywords: [],
        },
        'A'
      )
    ).toBe('/onboarding?source=blog&article=baci-vs-shopify-nigeria');

    expect(
      buildBlogOnboardingHref(
        {
          slug: 'baci-vs-shopify-nigeria',
          title: 'Baci vs Shopify',
          category: 'Comparisons',
          tags: [],
          keywords: [],
        },
        '<b>Boutique</b>'
      )
    ).toBe('/onboarding?source=blog&article=baci-vs-shopify-nigeria');

    expect(
      buildBlogOnboardingHref(
        {
          slug: 'baci-vs-shopify-nigeria',
          title: 'Baci vs Shopify',
          category: 'Comparisons',
          tags: [],
          keywords: [],
        },
        'javascript:alert(1)'
      )
    ).toBe('/onboarding?source=blog&article=baci-vs-shopify-nigeria');
  });
});
