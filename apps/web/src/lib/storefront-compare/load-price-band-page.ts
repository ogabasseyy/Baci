import { headers } from 'next/headers';
import { CONTENT_CLUSTER_SUPPORT } from '@/config/storefront-content-clusters';
import {
  getCachedCategoryPageData,
  getMerchantByIdentifier,
} from '@/lib/cached-data';
import {
  normalizeProduct,
  type ProductKeySpecsRecord,
  type RawDbProduct,
} from '@/lib/normalize-product';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { buildStoreUrl } from '@/lib/store-url';
import { buildCommercialGuideLinks } from '@/lib/storefront-content/build-commercial-guide-links';
import type { SupportedClusterCategory } from '@/lib/storefront-content/content-cluster-types';
import { loadPublishedClusterPostsSafely } from '@/lib/storefront-content/load-published-cluster-posts-safely';
import {
  getCountryShoppingContext,
  getStorefrontLocale,
} from '@/lib/storefront-localization';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { getStorefrontPathPrefix } from '@/lib/storefront-path-prefix';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { isDomainIdentifier } from '@/lib/validation';
import { buildPriceBandCandidate } from './compare-eligibility';
import { parseCandidatePrice } from './is-price-band-candidate-available';
import {
  COMMERCIAL_SUPPORT_PRODUCTS_PER_CATEGORY_LIMIT,
  getCuratedPriceBands,
} from './price-band-taxonomy';

interface PriceBandPageProduct {
  id: string;
  name: string;
  slug: string;
  category: string;
  category_slug: string;
  brand: string | null;
  price: number;
  condition: string;
  stock: number;
  manage_stock: boolean;
  availability: 'InStock' | 'OutOfStock';
  has_condition_offers: boolean;
  product_key_specs?: ProductKeySpecsRecord | null;
  image: string;
  description: string;
}

function isRawDbProduct(value: unknown): value is RawDbProduct {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'id' in value &&
      'name' in value &&
      'price' in value
  );
}

function isWithinBand(
  price: number,
  floor: number | undefined,
  ceiling: number
) {
  return price <= ceiling && (floor ? price > floor : true);
}

export async function getPriceBandStorefrontPathPrefix(
  routeIdentifier: string,
  merchantSlug: string
) {
  if (isDomainIdentifier(routeIdentifier)) {
    return '';
  }

  const headersList = await headers();

  return headersList.has('x-custom-domain') ||
    headersList.has('x-merchant-slug')
    ? ''
    : getStorefrontPathPrefix(headersList, merchantSlug);
}

function getSupportedClusterCategory(
  categorySlug: string
): SupportedClusterCategory | null {
  return categorySlug in CONTENT_CLUSTER_SUPPORT
    ? (categorySlug as SupportedClusterCategory)
    : null;
}

const _priceBandFormatterCache = new Map<string, Intl.NumberFormat>();

function getPriceBandFormatter(
  locale: string,
  currency: string
): Intl.NumberFormat {
  const key = `${locale}:${currency}`;
  let formatter = _priceBandFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    });
    _priceBandFormatterCache.set(key, formatter);
  }
  return formatter;
}

export {
  COMMERCIAL_SUPPORT_PRODUCTS_PER_CATEGORY_LIMIT,
  COMMERCIAL_SUPPORT_PRODUCTS_PER_CATEGORY_LIMIT as SITEMAP_COMMERCIAL_SUPPORT_PRODUCTS_PER_CATEGORY_LIMIT,
};

export async function loadPriceBandPage(
  args: {
    merchantSlug: string;
    categorySlug: string;
    priceBandSlug: string;
  },
  options: { includeRequestPathPrefix?: boolean } = {}
) {
  const includeRequestPathPrefix = options.includeRequestPathPrefix ?? true;

  const merchant = await getMerchantByIdentifier(args.merchantSlug);

  if (!merchant) {
    return null;
  }

  // Over-long / repeatedly-encoded bot segments can never match a category or
  // curated band; bail before getCachedCategoryPageData ->
  // getCachedCategoryPageShellData (local `'use cache'`, keyed on
  // categorySlug) runs with an unbounded key — the cached category fetch runs
  // BEFORE the curated-band check, so an unsafe priceBandSlug would otherwise
  // still trigger it. (merchantSlug is already bounded by
  // getMerchantByIdentifier above.)
  if (
    !evaluateStorefrontSlugSafety(args.categorySlug).safe ||
    !evaluateStorefrontSlugSafety(args.priceBandSlug).safe
  ) {
    return null;
  }

  const payoutCurrency = resolveMerchantCurrencyConfig(merchant).code;
  const band = getCuratedPriceBands(args.categorySlug, {
    merchantCurrency: payoutCurrency,
  }).find((candidate) => candidate.slug === args.priceBandSlug);

  if (!band) {
    return null;
  }

  const categoryData = await getCachedCategoryPageData(
    merchant.id,
    args.categorySlug,
    args.merchantSlug,
    0,
    COMMERCIAL_SUPPORT_PRODUCTS_PER_CATEGORY_LIMIT
  );

  if (
    !categoryData ||
    categoryData.isCollection ||
    categoryData.isInactiveCategory
  ) {
    return null;
  }

  if (
    categoryData.categoryQueryFailed ||
    categoryData.productsQueryFailed ||
    categoryData.productIdsQueryFailed
  ) {
    throw new Error('Price band inventory is temporarily unavailable');
  }

  const rawProducts = ((categoryData.products ?? []) as unknown[]).filter(
    isRawDbProduct
  );
  const normalizedProducts = rawProducts.map((product) =>
    normalizeProduct(product, { preferredCategorySlug: args.categorySlug })
  );

  const bandCandidate = buildPriceBandCandidate({
    categorySlug: args.categorySlug,
    band,
    products: normalizedProducts.map((product) => ({
      id: product.id,
      slug: product.slug,
      name: product.name,
      brand: product.brand,
      price: parseCandidatePrice(product.price),
      stock: product.stock,
      manage_stock: product.manage_stock,
      has_condition_offers: product.has_condition_offers,
    })),
  });

  const seenProductIdentities = new Set<string>();
  const products: PriceBandPageProduct[] = [];
  for (const product of normalizedProducts) {
    const numericPrice = parseCandidatePrice(product.price);
    if (
      !Number.isFinite(numericPrice) ||
      numericPrice <= 0 ||
      !isWithinBand(numericPrice, band.floor, band.ceiling)
    ) {
      continue;
    }
    const isAvailable =
      product.availability === 'InStock' ||
      Boolean(product.has_condition_offers);
    if (!isAvailable) {
      continue;
    }
    const key = product.id?.trim() || product.slug?.trim();
    if (key) {
      if (seenProductIdentities.has(key)) {
        continue;
      }
      seenProductIdentities.add(key);
    }
    products.push({
      id: product.id,
      name: product.name,
      slug: product.slug,
      category: product.category,
      category_slug: product.category_slug,
      brand: product.brand,
      price: numericPrice,
      condition: product.condition,
      stock: product.stock,
      manage_stock: product.manage_stock,
      availability: product.availability,
      has_condition_offers: product.has_condition_offers ?? false,
      product_key_specs: product.product_key_specs,
      image: product.image,
      description: product.description,
    });
  }

  const storeUrl = buildStoreUrl(merchant);
  const supportedClusterCategory = getSupportedClusterCategory(
    args.categorySlug
  );
  const guidePosts = supportedClusterCategory
    ? await loadPublishedClusterPostsSafely(merchant.id, {
        pageKind: 'price-band',
        categorySlug: supportedClusterCategory,
        priceBandSlug: band.slug,
      })
    : [];
  const categoryName = categoryData.fallbackName || args.categorySlug;
  const canonicalUrl = `${storeUrl}/${args.categorySlug}/best-under/${band.slug}`;
  const priceFormatter = getPriceBandFormatter(
    getStorefrontLocale(merchant.country),
    payoutCurrency
  );
  const ceilingText = priceFormatter.format(band.ceiling);
  const countryContext = getCountryShoppingContext(merchant.country);
  const countrySuffix = countryContext ? ` ${countryContext}` : '';
  const heading = `Best ${categoryName} Under ${ceilingText}${countrySuffix}`;
  return {
    merchant,
    canonicalUrl,
    metaTitle: buildStorefrontMetadataTitle({
      title: heading,
      suffix: merchant.business_name,
      fallback: categoryName,
    }).title,
    metaDescription: `Compare the best ${categoryName.toLowerCase()} under ${ceilingText}${countrySuffix}. See live prices, stock, condition, and buying options from ${merchant.business_name}.`,
    heading,
    intro: `These are the strongest ${categoryName.toLowerCase()} options under ${ceilingText}${countrySuffix}, based on live ${merchant.business_name} inventory with price, condition, and availability details.`,
    breadcrumbItems: [
      { name: merchant.business_name, url: storeUrl },
      { name: categoryName, url: `${storeUrl}/${args.categorySlug}` },
      { name: heading, url: canonicalUrl },
    ],
    products,
    guideLinks: supportedClusterCategory
      ? buildCommercialGuideLinks({
          storeUrl,
          posts: guidePosts,
          context: {
            pageKind: 'price-band',
            categorySlug: supportedClusterCategory,
            priceBandSlug: band.slug,
          },
        })
      : [],
    isIndexable: bandCandidate.isIndexable,
    pathPrefix: includeRequestPathPrefix
      ? await getPriceBandStorefrontPathPrefix(args.merchantSlug, merchant.slug)
      : '',
    payoutCurrency,
  };
}
