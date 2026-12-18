import { describe, expect, it } from 'vitest';
import { toProductIndexingFacts } from './to-product-indexing-facts';

describe('toProductIndexingFacts', () => {
  it('normalizes only the resolved product facts needed by the hard decision', () => {
    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'active',
        name: '  Linen Shirt  ',
        canonicalUrl: 'https://zorvexa.usebaci.com/fashion/linen-shirt',
      })
    ).toEqual({
      isStorePublished: true,
      isActive: true,
      name: 'Linen Shirt',
      canonicalUrl: 'https://zorvexa.usebaci.com/fashion/linen-shirt',
    });
  });

  it('does not infer active status when the resolved product status is absent or draft', () => {
    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: undefined,
        name: 'Linen Shirt',
        canonicalUrl: 'https://zorvexa.usebaci.com/fashion/linen-shirt',
      }).isActive
    ).toBe(false);
    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'draft',
        name: 'Linen Shirt',
        canonicalUrl: 'https://zorvexa.usebaci.com/fashion/linen-shirt',
      }).isActive
    ).toBe(false);
  });

  it('treats only ever-published standalone archived PDPs with non-blank slugs on published storefronts as indexable OutOfStock pages', () => {
    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'archived',
        hasPublicationHistory: true,
        slug: 'tecno-spark-slim',
        name: 'Tecno Spark Slim',
        canonicalUrl: 'https://ogabassey.com/smartphones/tecno-spark-slim',
      })
    ).toEqual({
      isStorePublished: true,
      isActive: true,
      name: 'Tecno Spark Slim',
      canonicalUrl: 'https://ogabassey.com/smartphones/tecno-spark-slim',
    });

    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'archived',
        hasPublicationHistory: false,
        slug: 'never-published-phone',
        name: 'Never Published Phone',
        canonicalUrl: 'https://ogabassey.com/smartphones/never-published-phone',
      }).isActive
    ).toBe(false);

    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'archived',
        hasPublicationHistory: true,
        slug: '   ',
        name: 'Blank Slug Archived Phone',
        canonicalUrl: 'https://ogabassey.com/products/blank-slug',
      }).isActive
    ).toBe(false);

    expect(
      toProductIndexingFacts({
        isStorePublished: false,
        status: 'archived',
        hasPublicationHistory: true,
        slug: 'tecno-spark-slim',
        name: 'Tecno Spark Slim',
        canonicalUrl: 'https://ogabassey.com/smartphones/tecno-spark-slim',
      }).isStorePublished
    ).toBe(false);

    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'archived',
        parentProductId: 'parent-iphone-16',
        hasPublicationHistory: true,
        slug: 'archived-consolidated-child',
        name: 'Archived Consolidated Child',
        canonicalUrl:
          'https://ogabassey.com/smartphones/archived-consolidated-child',
      }).isActive
    ).toBe(false);
  });
});

it('suppresses only the disputed archive, allowing republication and unrelated products', () => {
  const input = {
    isStorePublished: true,
    status: 'archived',
    productId: '7d87c536-54ce-41ff-b211-3baa963bbbca',
    hasPublicationHistory: true,
    name: 'Acer Nitro 16',
    slug: 'acer-nitro-16-anv16',
    canonicalUrl: 'https://ogabassey.com/laptops/acer-nitro-16-anv16',
  };
  expect(toProductIndexingFacts(input).isActive).toBe(false);
  expect(toProductIndexingFacts({ ...input, status: 'active' }).isActive).toBe(
    true
  );
  expect(
    toProductIndexingFacts({ ...input, productId: 'other' }).isActive
  ).toBe(true);
});
