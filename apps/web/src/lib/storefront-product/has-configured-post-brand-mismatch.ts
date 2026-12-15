import { AMBIGUOUS_FAMILY_ALIAS_PARENT } from '@/config/storefront-gaming-laptop-taxonomy';
import { generateSlug } from '@/lib/seo-utils';
import type {
  PublishedClusterPost,
  SupportedClusterCategory,
} from '@/lib/storefront-content/content-cluster-types';
import { getPostTokenGroups } from '@/lib/storefront-content/get-post-token-groups';
import { hasPhrase } from '@/lib/storefront-content/has-content-cluster-phrase';
import { inferContentClusterContext } from '@/lib/storefront-content/infer-content-cluster-context';
import { normalizeClusterText } from '@/lib/storefront-content/normalize-cluster-text';
import { resolveConfiguredProductBrandKeys } from './resolve-configured-product-brand-keys';

function inferConfiguredBrandsFromText(
  text: string | null | undefined,
  categorySlug: SupportedClusterCategory,
  brandAliases: Record<string, readonly string[]>
): string[] {
  const normalized = normalizeClusterText(text ?? '');
  const haystack =
    categorySlug === 'laptops' || categorySlug === 'gaming-laptops'
      ? normalized.replace(
          /\bmicrosoft (?:office|365|excel|word|teams|powerpoint|windows)\b/g,
          ' '
        )
      : normalized;
  if (!haystack) {
    return [];
  }

  return Object.entries(brandAliases)
    .filter(([, aliases]) =>
      aliases.some((alias) =>
        AMBIGUOUS_FAMILY_ALIAS_PARENT[alias]
          ? hasPhrase(haystack, alias) &&
            (hasPhrase(haystack, AMBIGUOUS_FAMILY_ALIAS_PARENT[alias]) ||
              categorySlug === 'gaming-laptops')
          : hasPhrase(haystack, alias)
      )
    )
    .map(([brand]) => brand);
}

/**
 * Returns `true` when both the PDP product and the candidate blog post map to
 * configured brand families within `categorySlug` and share zero brand overlap.
 *
 * Brand-neutral roundup posts (where no configured brand is detected) and PDPs
 * with unmapped third-party publisher brands (e.g. `EA Sports` on `playstation-5`)
 * return `false` so legitimate platform/category guides still render.
 */
export function hasConfiguredPostBrandMismatch(
  post: PublishedClusterPost,
  categorySlug: SupportedClusterCategory,
  productBrand: string | null | undefined,
  productName: string,
  merchantBusinessName?: string | null
): boolean {
  const { brandAliases, configuredProductBrands, normalizedBrands } =
    resolveConfiguredProductBrandKeys(
      categorySlug,
      productBrand,
      productName,
      merchantBusinessName
    );

  if (configuredProductBrands.length === 0) {
    return false;
  }

  // When the post title explicitly names one or more configured brands (e.g.
  // "Google Pixel 6 Camera & Buyer Guide"), treat those title brands as the
  // authoritative brand subject so a passing rival mention in `excerpt`
  // ("Android alternative to iPhone") cannot leak onto a competing brand's PDP.
  const titleBrands = inferConfiguredBrandsFromText(
    post.title,
    categorySlug,
    brandAliases
  );
  if (titleBrands.length > 0) {
    return !titleBrands.some((brand) =>
      normalizedBrands.includes(generateSlug(brand))
    );
  }

  const inferred = inferContentClusterContext(post);
  const metadataBrands = inferConfiguredBrandsFromText(
    [
      post.slug.replace(/-/g, ' '),
      post.excerpt,
      ...(post.tags ?? []),
      ...(post.keywords ?? []),
    ]
      .filter(Boolean)
      .join(' '),
    categorySlug,
    brandAliases
  );
  const candidatePostBrands = Array.from(
    new Set([...inferred.brands, ...metadataBrands])
  );
  const configuredPostBrands = candidatePostBrands.filter(
    (brand) => generateSlug(brand) in brandAliases
  );

  if (configuredPostBrands.length === 0) {
    return false;
  }

  const hasBrandMatch =
    configuredPostBrands.some((brand) =>
      normalizedBrands.includes(generateSlug(brand))
    ) ||
    normalizedBrands.some((brand) => {
      const brandTokens = brand.split('-').filter(Boolean);
      return (
        brandTokens.length > 0 &&
        getPostTokenGroups(post).some((tokens) =>
          tokens.some((_, idx) =>
            brandTokens.every((token, offset) => tokens[idx + offset] === token)
          )
        )
      );
    });

  return !hasBrandMatch;
}
