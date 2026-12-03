import { describe, expect, it } from 'vitest';
import { mapHomeProductCards } from './map-home-product-card';

describe('mapHomeProductCards', () => {
  it('omits description by default while mapping required card fields', () => {
    const [card] = mapHomeProductCards([
      {
        id: 'prod-1',
        name: 'iPhone 17 Pro',
        slug: 'iphone-17-pro',
        price: 1_950_000,
        description: 'Full description should not cross when omitted.',
        image: '/iphone.jpg',
        category: 'Smartphones',
        category_slug: 'smartphones',
        condition: 'new',
      },
    ]);

    expect(card).toEqual({
      id: 'prod-1',
      slug: 'iphone-17-pro',
      name: 'iPhone 17 Pro',
      price: '₦1,950,000',
      rawPrice: 1_950_000,
      image: '/iphone.jpg',
      category: 'Smartphones',
      categorySlug: 'smartphones',
      condition: 'New',
      images: [],
    });
    expect(card).not.toHaveProperty('description');
  });

  it('normalizes legacy comma-delimited color strings when colors array is absent', () => {
    const [card] = mapHomeProductCards(
      [
        {
          id: 'prod-2',
          name: 'Pixel 10',
          price: 1_200_000,
          image: '/pixel.jpg',
          images: ['/pixel-obsidian.jpg', '/pixel-porcelain.jpg'],
          color: 'Obsidian, Porcelain',
        },
      ],
      undefined,
      { includeGalleryImages: false }
    );

    expect(card.colors).toEqual(['Obsidian', 'Porcelain']);
    expect(card.images).toEqual(['/pixel-obsidian.jpg', '/pixel-porcelain.jpg']);
  });
});
