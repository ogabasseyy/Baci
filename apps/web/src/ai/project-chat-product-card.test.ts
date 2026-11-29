import { describe, expect, it } from 'vitest';
import { projectChatProductCard } from './project-chat-product-card';

describe('projectChatProductCard', () => {
  it('formats a configurable product with a From price label and storefront path', () => {
    const card = projectChatProductCard(
      {
        id: 'p1',
        name: 'iPhone 11',
        slug: 'iphone-11',
        brand: 'Apple',
        category: 'Smartphones',
        description: 'Apple iPhone 11',
        status: 'active',
        price: 244318.19,
        stock: 3,
        has_variants: true,
        image_url: 'https://cdn.example.com/iphone-11.png',
      },
      'ogabassey',
      'NGN'
    );

    expect(card).toMatchObject({
      name: 'iPhone 11',
      slug: 'iphone-11',
      brand: 'Apple',
      currency: 'NGN',
      imageUrl: 'https://cdn.example.com/iphone-11.png',
      priceLabel: expect.stringContaining('From'),
    });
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
