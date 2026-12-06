import { describe, expect, it } from 'vitest';
import { projectChatProductCard } from './project-chat-product-card';

describe('projectChatProductCard', () => {
  it.each([
    ['ogabassey', 'iphone-11', false],
    ['demo--store', 'iphone-11', false],
    ['ogabassey', 'iphone-11-r1.1', false],
    ['ogabassey', 'café-phone', true],
  ] as const)('formats a product card for %s with slug %s', (storeSlug, slug, storefrontOnly) => {
    const card = projectChatProductCard(
      {
        id: 'p1',
        name: 'iPhone 11',
        slug,
        brand: 'Apple',
        category: 'Smartphones',
        description: 'Apple iPhone 11',
        status: 'active',
        price: 244318.19,
        stock: 3,
        has_variants: true,
        image_url: 'https://cdn.example.com/iphone-11.png',
      },
      storeSlug,
      'NGN'
    );

    expect(card).toMatchObject({
      name: 'iPhone 11',
      slug,
      storeSlug,
      productPath: `/${storeSlug}/smartphones/${encodeURIComponent(slug)}`,
      brand: 'Apple',
      currency: 'NGN',
      imageUrl: 'https://cdn.example.com/iphone-11.png',
      priceLabel: expect.stringContaining('From'),
    });
    expect(Boolean(card?.storefrontOnly)).toBe(storefrontOnly);
  });

  it('returns null when slug is invalid', () => {
    expect(
      projectChatProductCard(
        {
          id: 'p2',
          name: 'Bad Slug',
          slug: '../evil',
          brand: null,
          category: null,
          description: null,
          image_url: null,
          status: 'active',
          price: 1000,
          stock: 1,
        },
        'ogabassey',
        'NGN'
      )
    ).toBeNull();
  });
});
