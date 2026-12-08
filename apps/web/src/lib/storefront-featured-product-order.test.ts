import { describe, expect, it } from 'vitest';
import {
  isOutOfStockListItem,
  prioritizeInStockFeaturedList,
} from './storefront-featured-product-order';

describe('storefront-featured-product-order', () => {
  it('detects single and multi-offer out-of-stock ListItem entries accurately', () => {
    expect(
      isOutOfStockListItem({
        '@type': 'ListItem',
        position: 1,
        item: { offers: { availability: 'https://schema.org/OutOfStock' } },
      })
    ).toBe(true);
    expect(
      isOutOfStockListItem({
        '@type': 'ListItem',
        position: 1,
        item: {
          offers: [
            { availability: 'https://schema.org/OutOfStock' },
            { availability: 'https://schema.org/OutOfStock' },
          ],
        },
      })
    ).toBe(true);
    expect(
      isOutOfStockListItem({
        '@type': 'ListItem',
        position: 1,
        item: {
          offers: [
            { availability: 'https://schema.org/OutOfStock' },
            { availability: 'https://schema.org/InStock' },
          ],
        },
      })
    ).toBe(false);
    expect(isOutOfStockListItem({ '@type': 'ListItem', item: {} })).toBe(false);
    expect(isOutOfStockListItem(null)).toBe(false);
  });

  it('stably orders in-stock featured items ahead of out-of-stock items and re-indexes positions', () => {
    const mainEntity = {
      '@type': 'ItemList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          item: {
            name: 'Sold Out A',
            offers: { availability: 'https://schema.org/OutOfStock' },
          },
        },
        {
          '@type': 'ListItem',
          position: 2,
          item: {
            name: 'In Stock B',
            offers: { availability: 'https://schema.org/InStock' },
          },
        },
        {
          '@type': 'ListItem',
          position: 3,
          item: {
            name: 'Sold Out C',
            offers: [{ availability: 'https://schema.org/OutOfStock' }],
          },
        },
        {
          '@type': 'ListItem',
          position: 4,
          item: {
            name: 'In Stock D',
            offers: [
              { availability: 'https://schema.org/OutOfStock' },
              { availability: 'https://schema.org/InStock' },
            ],
          },
        },
      ],
    };

    const result = prioritizeInStockFeaturedList(mainEntity);
    const items = result.itemListElement as Array<{
      position: number;
      item: { name: string };
    }>;

    expect(items.map((entry) => [entry.position, entry.item.name])).toEqual([
      [1, 'In Stock B'],
      [2, 'In Stock D'],
      [3, 'Sold Out A'],
      [4, 'Sold Out C'],
    ]);
  });

  it('returns the original mainEntity unchanged when items are all in-stock, all out-of-stock, or fewer than 2', () => {
    const single = {
      '@type': 'ItemList',
      itemListElement: [{ '@type': 'ListItem', position: 1, item: {} }],
    };
    expect(prioritizeInStockFeaturedList(single)).toBe(single);

    const allInStock = {
      '@type': 'ItemList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          item: { offers: { availability: 'https://schema.org/InStock' } },
        },
        {
          '@type': 'ListItem',
          position: 2,
          item: { offers: { availability: 'https://schema.org/InStock' } },
        },
      ],
    };
    expect(prioritizeInStockFeaturedList(allInStock)).toBe(allInStock);
  });

  it('keeps offer-less and unknown-availability items between affirmative in-stock and out-of-stock items and recognizes http/bare OutOfStock tokens', () => {
    expect(
      isOutOfStockListItem({
        '@type': 'ListItem',
        item: { offers: { availability: 'http://schema.org/OutOfStock' } },
      })
    ).toBe(true);
    expect(
      isOutOfStockListItem({
        '@type': 'ListItem',
        item: { offers: { availability: 'OutOfStock' } },
      })
    ).toBe(true);

    const mainEntity = {
      '@type': 'ItemList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          item: { name: 'Offerless Item' },
        },
        {
          '@type': 'ListItem',
          position: 2,
          item: {
            name: 'Sold Out Legacy',
            offers: { availability: 'http://schema.org/OutOfStock' },
          },
        },
        {
          '@type': 'ListItem',
          position: 3,
          item: {
            name: 'In Stock Item',
            offers: { availability: 'https://schema.org/InStock' },
          },
        },
        {
          '@type': 'ListItem',
          position: 4,
          item: {
            name: 'Limited Item',
            offers: { availability: 'LimitedAvailability' },
          },
        },
      ],
    };

    const result = prioritizeInStockFeaturedList(mainEntity);
    const items = result.itemListElement as Array<{
      position: number;
      item: { name: string };
    }>;

    expect(items.map((entry) => [entry.position, entry.item.name])).toEqual([
      [1, 'In Stock Item'],
      [2, 'Limited Item'],
      [3, 'Offerless Item'],
      [4, 'Sold Out Legacy'],
    ]);
  });

  it('keeps PreOrder, PreSale, and BackOrder out of the immediate in-stock promotion bucket', () => {
    const mainEntity = {
      '@type': 'ItemList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          item: {
            name: 'PreOrder Phone',
            offers: { availability: 'https://schema.org/PreOrder' },
          },
        },
        {
          '@type': 'ListItem',
          position: 2,
          item: {
            name: 'BackOrder Laptop',
            offers: { availability: 'BackOrder' },
          },
        },
        {
          '@type': 'ListItem',
          position: 3,
          item: {
            name: 'Sold Out Tablet',
            offers: { availability: 'https://schema.org/OutOfStock' },
          },
        },
        {
          '@type': 'ListItem',
          position: 4,
          item: {
            name: 'In Stock Watch',
            offers: { availability: 'https://schema.org/InStock' },
          },
        },
        {
          '@type': 'ListItem',
          position: 5,
          item: {
            name: 'InStoreOnly Speaker',
            offers: { availability: 'https://schema.org/InStoreOnly' },
          },
        },
      ],
    };

    const result = prioritizeInStockFeaturedList(mainEntity);
    const items = result.itemListElement as Array<{
      position: number;
      item: { name: string };
    }>;

    expect(items.map((entry) => [entry.position, entry.item.name])).toEqual([
      [1, 'In Stock Watch'],
      [2, 'InStoreOnly Speaker'],
      [3, 'PreOrder Phone'],
      [4, 'BackOrder Laptop'],
      [5, 'Sold Out Tablet'],
    ]);
  });
});
