import { STOREFRONT_POLICY_ROUTES } from '@/config/storefront-policy-routes';
import { generateStorefrontProductSlug } from '@/lib/generate-storefront-product-slug';
import { getStorefrontProductPath } from '@/lib/get-storefront-product-path';
import { getValidatedProductUrl } from '@/lib/seo-utils';

type AgentProductUrlInput = {
  baseUrl: string;
  product: {
    id: string;
    slug?: string | null;
    name: string;
    category?: string | null;
    category_slug?: string | null;
    canonical_url?: string | null;
    categories?: { name?: string | null; slug?: string | null } | null;
  };
};

export type AgentPolicyUrls = {
  privacy_policy_url: string;
  return_policy_url: string;
  shipping_policy_url: string;
  terms_of_service_url: string;
};

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function buildAgentProductUrl({
  baseUrl,
  product,
}: AgentProductUrlInput): string {
  if (!product) {
    throw new TypeError('Agent product URL requires a product.');
  }

  if (!product.id || !product.name) {
    throw new TypeError('Agent product URL requires product id and name.');
  }

  const productForUrl = {
    id: product.id,
    name: product.name,
    slug: product.slug ?? undefined,
    category: product.category ?? null,
    category_slug: product.category_slug ?? undefined,
    canonical_url: product.canonical_url ?? null,
    categories: product.categories
      ? {
          name: product.categories.name ?? undefined,
          slug: product.categories.slug ?? undefined,
        }
      : null,
  };
  return getValidatedProductUrl(productForUrl, baseUrl);
}

export function buildAgentPolicyUrls(baseUrl: string): AgentPolicyUrls {
  const root = trimTrailingSlash(baseUrl);

  return {
    privacy_policy_url: `${root}${STOREFRONT_POLICY_ROUTES.privacy}`,
    return_policy_url: `${root}${STOREFRONT_POLICY_ROUTES.returns}`,
    shipping_policy_url: `${root}${STOREFRONT_POLICY_ROUTES.shipping}`,
    terms_of_service_url: `${root}${STOREFRONT_POLICY_ROUTES.terms}`,
  };
}

export interface ProductCategorySectionCandidate {
  id: string;
  name: string;
  slug?: string | null;
  canonical_url?: string | null;
  category?: string | null;
  category_slug?: string | null;
  categories?:
    | { name?: string | null; slug?: string | null }
    | Array<{ name?: string | null; slug?: string | null }>
    | null;
}

/**
 * Validates that a storefront product markdown route's `[section]` segment
 * either uses the canonical `/products/{slug}` fallback or matches one of the
 * product's real category slugs.
 */
export function matchesStorefrontProductCategorySection(
  section: string,
  product: ProductCategorySectionCandidate
): boolean {
  const normalizedSection = section.trim().toLowerCase();
  if (!normalizedSection) {
    return false;
  }
  if (normalizedSection === 'products') {
    return true;
  }

  const categoryEntries = Array.isArray(product.categories)
    ? product.categories
    : product.categories
      ? [product.categories]
      : [];
  const primaryCategory = categoryEntries[0];
  const canonicalPath = getStorefrontProductPath({
    id: product.id,
    name: product.name,
    slug: product.slug ?? undefined,
    canonical_url: product.canonical_url ?? null,
    category: product.category ?? null,
    category_slug: product.category_slug ?? undefined,
    categories: primaryCategory
      ? {
          name: primaryCategory.name ?? undefined,
          slug: primaryCategory.slug ?? undefined,
        }
      : null,
  });
  const canonicalCategorySegment = canonicalPath
    .split('/')
    .filter(Boolean)[0]
    ?.toLowerCase();
  if (canonicalCategorySegment === normalizedSection) {
    return true;
  }

  const candidateSlugs = [
    product.category_slug,
    ...categoryEntries.flatMap((entry) => [
      entry?.slug,
      entry?.name ? generateStorefrontProductSlug(entry.name) : undefined,
    ]),
    product.category
      ? generateStorefrontProductSlug(product.category)
      : undefined,
  ];
  return candidateSlugs.some(
    (candidate) => candidate?.trim().toLowerCase() === normalizedSection
  );
}
