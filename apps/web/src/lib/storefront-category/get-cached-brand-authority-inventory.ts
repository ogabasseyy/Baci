import { cacheLife, cacheTag } from 'next/cache';
import { getMerchantPublicationIdCacheTag } from '@/lib/merchant-publication-data-cache-tags';
import { normalizeMerchantId } from '@/lib/normalize-merchant-id';
import type { RawDbProduct } from '@/lib/normalize-product';
import { ExpectedBrandAuthorityInventoryRejectionError } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import { brandAuthorityPublicData } from '@/lib/storefront-category/brand-authority-public-data';
import { isBrandAuthorityProductInStock } from '@/lib/storefront-category/brand-authority-stock-filter';
import { brandAuthorityTaxonomy } from '@/lib/storefront-category/brand-authority-taxonomy';
import type { BrandAuthorityEntry } from '@/lib/storefront-category/category-hub-types';
import { hydrateProjectedBrandAuthorityStock } from './projected-brand-authority-stock';
import { readBrandAuthorityEligibilityPool } from './read-brand-authority-eligibility-pool';
import {
  matchesBrandAuthorityCategory,
  OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
  readBrandAuthorityFullInventory,
} from './read-brand-authority-full-inventory';
import {
  BRAND_AUTHORITY_CACHE_TIMEOUT_MS,
  runBoundedBrandAuthorityCacheRead,
} from './run-bounded-brand-authority-cache-read';

export { BRAND_AUTHORITY_PRODUCT_LIMIT } from '@/lib/storefront-category/brand-authority-product-limit';
export {
  BRAND_AUTHORITY_MAX_QUERY_PAGES,
  BRAND_AUTHORITY_PRODUCTS_SELECT,
  BRAND_AUTHORITY_QUERY_PAGE_SIZE,
  matchesBrandAuthorityCategory,
  OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
} from './read-brand-authority-full-inventory';
export { BRAND_AUTHORITY_CACHE_TIMEOUT_MS };

/** Optional enrichment must prove a complete pool within a fixed work budget. */
export interface BrandAuthorityInventoryBudget {
  maxProducts: number;
}

async function readCachedBrandAuthorityInventory(
  merchantId: string,
  publicationTag: string,
  categorySlug: string,
  entry: BrandAuthorityEntry,
  maxProducts?: number
) {
  'use cache';

  try {
    // Both bounded and unbounded reads hit get_storefront_brand_authority_pool_v1,
    // which filters active categories and published merchants. Tag both paths so
    // category toggles and publish/unpublish expire cached results.
    if (maxProducts !== undefined) {
      cacheLife('storefront-page');
    } else {
      cacheLife('products');
    }
    cacheTag(
      'products',
      `products-${merchantId}`,
      'categories',
      `categories-${merchantId}`,
      publicationTag
    );
  } catch {
    // Unit tests run without Cache Components enabled.
  }

  return await runBoundedBrandAuthorityCacheRead(
    maxProducts !== undefined,
    (signal) =>
      readInventory(merchantId, categorySlug, entry, maxProducts, signal)
  );
}

async function readInventory(
  merchantId: string,
  categorySlug: string,
  entry: BrandAuthorityEntry,
  maxProducts?: number,
  signal?: AbortSignal
) {
  if (
    maxProducts !== undefined &&
    (!Number.isInteger(maxProducts) ||
      maxProducts < 1 ||
      maxProducts > OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS)
  ) {
    throw new Error('Invalid brand authority inventory budget');
  }
  const supabase = brandAuthorityPublicData.createClient(signal);
  const brandValues = brandAuthorityTaxonomy.getBrandQueryValues(entry);

  if (maxProducts !== undefined) {
    const pool = await readBrandAuthorityEligibilityPool(
      supabase,
      merchantId,
      categorySlug,
      brandValues,
      maxProducts
    );
    signal?.throwIfAborted();
    if (pool === null) {
      return {
        ok: false as const,
        errorMessage: 'Brand authority category unavailable',
      };
    }
    if (pool.truncated || pool.products.length > maxProducts) {
      return {
        ok: false as const,
        errorMessage: 'Brand authority inventory exceeds complete-pool budget',
      };
    }
    const matchingRows = pool.products.filter((product) =>
      matchesBrandAuthorityCategory(product, categorySlug)
    );
    const products = await hydrateProjectedBrandAuthorityStock(
      supabase,
      merchantId,
      matchingRows
    );
    signal?.throwIfAborted();
    return summarizeInventory(products.filter(isBrandAuthorityProductInStock));
  }

  const products = await readBrandAuthorityFullInventory(
    supabase,
    merchantId,
    categorySlug,
    brandValues,
    signal
  );
  return summarizeInventory(products);
}

function summarizeInventory(products: RawDbProduct[]) {
  const latestUpdatedAt = products[0]?.updated_at;
  return {
    ok: true as const,
    value: {
      latestUpdatedAt:
        typeof latestUpdatedAt === 'string' ? latestUpdatedAt : null,
      productCount: products.length,
      productCountIsLowerBound: false,
      products,
    },
  };
}

export async function getCachedBrandAuthorityInventory(
  merchantId: string,
  categorySlug: string,
  entry: BrandAuthorityEntry,
  budget?: BrandAuthorityInventoryBudget
) {
  const normalizedMerchantId = normalizeMerchantId(merchantId);
  if (!normalizedMerchantId) throw new Error('Invalid merchant ID');
  const publicationTag = getMerchantPublicationIdCacheTag(normalizedMerchantId);
  if (!publicationTag) {
    // Do not cache a result that publish and unpublish cannot invalidate.
    throw new Error('Merchant ID exceeds the publication cache tag limit');
  }

  const result = await readCachedBrandAuthorityInventory(
    normalizedMerchantId,
    publicationTag,
    categorySlug,
    entry,
    budget?.maxProducts
  );
  if (!result.ok) {
    throw new ExpectedBrandAuthorityInventoryRejectionError(
      result.errorMessage
    );
  }
  return result.value;
}
