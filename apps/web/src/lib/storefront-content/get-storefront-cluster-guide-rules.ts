import { CONTENT_CLUSTER_SUPPORT } from '@/config/storefront-content-clusters';
import type { StorefrontClusterRule } from './storefront-cluster-guide-request';

const STOREFRONT_CLUSTER_RULES: StorefrontClusterRule[] = Object.entries(
  CONTENT_CLUSTER_SUPPORT
).map(([categorySlug, support], ruleOrder) => ({
  article_tokens: [...support.articleTokens],
  category_names: [...support.categoryNames],
  category_slug: categorySlug,
  rule_order: ruleOrder,
}));

const GAMING_LAPTOP_CLUSTER_RULES = STOREFRONT_CLUSTER_RULES.filter(
  (rule) => rule.category_slug !== 'gaming' && rule.category_slug !== 'laptops'
);

/**
 * The classifier rules for a category. A category without a rule of its own
 * gets none, so the database fails closed instead of broad-scanning.
 */
export function getStorefrontClusterGuideRules(
  categorySlug: string
): StorefrontClusterRule[] {
  if (
    !STOREFRONT_CLUSTER_RULES.some(
      (rule) => rule.category_slug === categorySlug
    )
  ) {
    return [];
  }
  return categorySlug === 'gaming-laptops'
    ? GAMING_LAPTOP_CLUSTER_RULES
    : STOREFRONT_CLUSTER_RULES;
}
