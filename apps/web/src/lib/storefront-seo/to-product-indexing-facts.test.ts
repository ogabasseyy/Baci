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

  it('treats all resolved standalone archived PDPs on published storefronts as indexable OutOfStock pages while keeping unpublished stores non-indexable', () => {
    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'archived',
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
        isStorePublished: false,
        status: 'archived',
        name: 'Tecno Spark Slim',
        canonicalUrl: 'https://ogabassey.com/smartphones/tecno-spark-slim',
      }).isStorePublished
    ).toBe(false);

    expect(
      toProductIndexingFacts({
        isStorePublished: true,
        status: 'archived',
        parentProductId: 'parent-iphone-16',
        name: 'Archived Consolidated Child',
        canonicalUrl:
          'https://ogabassey.com/smartphones/archived-consolidated-child',
      }).isActive
    ).toBe(false);
  });
});
