import { describe, expect, it } from 'vitest';
import { CONTENT_CLUSTER_SUPPORT } from '@/config/storefront-content-clusters';
import { getStorefrontClusterGuideRules } from './get-storefront-cluster-guide-rules';

const supported = Object.keys(CONTENT_CLUSTER_SUPPORT);
const slugsFor = (categorySlug: string) =>
  getStorefrontClusterGuideRules(categorySlug).map(
    (rule) => rule.category_slug
  );

describe('getStorefrontClusterGuideRules', () => {
  it('returns every supported rule in configuration order', () => {
    const rules = getStorefrontClusterGuideRules('smartphones');

    expect(rules.map((rule) => rule.category_slug)).toEqual(supported);
    expect(rules.map((rule) => rule.rule_order)).toEqual(
      supported.map((_slug, index) => index)
    );
    expect(rules[0]).toEqual({
      article_tokens: [...CONTENT_CLUSTER_SUPPORT.smartphones.articleTokens],
      category_names: [...CONTENT_CLUSTER_SUPPORT.smartphones.categoryNames],
      category_slug: 'smartphones',
      rule_order: 0,
    });
  });

  it('leaves the gaming and laptops rules out for gaming laptops', () => {
    expect(slugsFor('gaming-laptops')).toEqual(
      supported.filter((slug) => slug !== 'gaming' && slug !== 'laptops')
    );
  });

  it.each([
    'uncategorized',
    '',
    'constructor',
    'Smartphones',
  ])('returns no rules for the unsupported category "%s"', (categorySlug) => {
    expect(getStorefrontClusterGuideRules(categorySlug)).toEqual([]);
  });
});
