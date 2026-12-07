import { cacheLife, cacheTag } from 'next/cache';
import { createStorefrontReadDeadline } from '@/lib/create-storefront-read-deadline';
import { hydrateAndSanitizePublicProducts } from '@/lib/hydrate-public-products';
import { getMerchantPublicationIdCacheTag } from '@/lib/merchant-publication-data-cache-tags';
import { normalizeMerchantId } from '@/lib/normalize-merchant-id';
import type { RawDbProduct } from '@/lib/normalize-product';
import { PRODUCT_KEY_SPECS_RELATION_SELECT } from '@/lib/product-key-specs-select';
import { generateSlug } from '@/lib/seo-utils';
import { ExpectedBrandAuthorityInventoryRejectionError } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import { brandAuthorityPublicData } from '@/lib/storefront-category/brand-authority-public-data';
import { isBrandAuthorityProductInStock } from '@/lib/storefront-category/brand-authority-stock-filter';
import { brandAuthorityTaxonomy } from '@/lib/storefront-category/brand-authority-taxonomy';
import type { BrandAuthorityEntry } from '@/lib/storefront-category/category-hub-types';
import { buildBrandAuthorityProductFilter } from './build-brand-authority-product-filter';
import { hydrateProjectedBrandAuthorityStock } from './projected-brand-authority-stock';
import { readBrandAuthorityEligibilityPool } from './read-brand-authority-eligibility-pool';

export { BRAND_AUTHORITY_PRODUCT_LIMIT } from '@/lib/storefront-category/brand-authority-product-limit';
export const BRAND_AUTHORITY_MAX_QUERY_PAGES = 20;
/** Complete-pool ceiling shared by optional PDP and article enrichment. */
export const OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS = 300;
export const BRAND_AUTHORITY_QUERY_PAGE_SIZE = 100;
export const BRAND_AUTHORITY_PRODUCTS_SELECT = `
  id, name, slug, description, images, category, brand, price,
  compare_at_price, condition, stock, stock_quantity, manage_stock,
  is_parent, parent_product_id, ${PRODUCT_KEY_SPECS_RELATION_SELECT},
  has_condition_offers, updated_at,
  categories:category_id(id, name, slug),
  product_categories(categories(id, name, slug))
`;

export function matchesBrandAuthorityCategory(
  product: RawDbProduct,
  categorySlug: string
): boolean {
  const targetSlug = generateSlug(categorySlug);

  if (
    Array.isArray(product.product_categories) &&
    product.product_categories.some((entry) => {
      const slug = entry?.categories?.slug;
      return (
        slug === categorySlug ||
        (slug ? generateSlug(slug) === targetSlug : false)
      );
    })
  ) {
    return true;
  }

  const directCategories = Array.isArray(product.categories)
    ? product.categories
    : product.categories
      ? [product.categories]
      : [];
  if (
    directCategories.some((cat) => {
      const slug = cat?.slug;
      return (
        slug === categorySlug ||
        (slug ? generateSlug(slug) === targetSlug : false)
      );
    })
  ) {
    return true;
  }

  if (
    typeof product.category === 'string' &&
    product.category.trim().length > 0 &&
    generateSlug(product.category) === targetSlug
  ) {
    return true;
  }

  return false;
}

export const BRAND_AUTHORITY_CACHE_TIMEOUT_MS = 4_500;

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
    if (maxProducts !== undefined) {
      // The bounded pool joins the published merchant, so publish and
      // unpublish must expire both available and unavailable results.
      cacheLife('storefront-page');
      cacheTag(
        'products',
        `products-${merchantId}`,
        'categories',
        `categories-${merchantId}`,
        publicationTag
      );
    } else {
      cacheLife('products');
      cacheTag('products', `products-${merchantId}`);
    }
  } catch {
    // Unit tests run without Cache Components enabled.
  }

  const deadline =
    maxProducts !== undefined
      ? createStorefrontReadDeadline(BRAND_AUTHORITY_CACHE_TIMEOUT_MS)
      : null;
  try {
    if (!deadline) {
      return await readInventory(merchantId, categorySlug, entry, maxProducts);
    }
    const inventoryPromise = readInventory(
      merchantId,
      categorySlug,
      entry,
      maxProducts,
      deadline.signal
    );
    inventoryPromise.catch(() => {
      // Prevent unhandled rejections if the inner deadline rejects first.
    });
    return await Promise.race([inventoryPromise, deadline.promise]);
  } catch (error) {
    if (deadline?.signal.aborted) {
      throw deadline.signal.reason;
    }
    throw error;
  } finally {
    deadline?.cleanup();
  }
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
    const rows = await readBrandAuthorityEligibilityPool(
      supabase,
      merchantId,
      categorySlug,
      brandValues,
      maxProducts
    );
    signal?.throwIfAborted();
    if (rows === null) {
      return {
        ok: false as const,
        errorMessage: 'Brand authority category unavailable',
      };
    }
    if (rows.length > maxProducts) {
      return {
        ok: false as const,
        errorMessage: 'Brand authority inventory exceeds complete-pool budget',
      };
    }
    const matchingRows = rows.filter((product) =>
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

  return readFullInventory(supabase, merchantId, categorySlug, brandValues);
}

async function readFullInventory(
  supabase: ReturnType<typeof brandAuthorityPublicData.createClient>,
  merchantId: string,
  categorySlug: string,
  brandValues: readonly string[]
) {
  const { parentFilter, singleBrand } =
    buildBrandAuthorityProductFilter(brandValues);
  const productSelect: string = BRAND_AUTHORITY_PRODUCTS_SELECT;
  const inStockProducts: RawDbProduct[] = [];
  let from = 0;

  for (let page = 0; page < BRAND_AUTHORITY_MAX_QUERY_PAGES; page++) {
    const baseQuery = supabase
      .from('products')
      .select(productSelect)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .or(parentFilter);
    const brandQuery = singleBrand
      ? baseQuery.ilike('brand', singleBrand)
      : baseQuery;
    const { data, error } = await brandQuery
      .order('updated_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + BRAND_AUTHORITY_QUERY_PAGE_SIZE - 1);

    if (error) {
      throw error;
    }

    const rawProducts = (data ?? []) as unknown as RawDbProduct[];

    if (
      page + 1 >= BRAND_AUTHORITY_MAX_QUERY_PAGES &&
      rawProducts.length === BRAND_AUTHORITY_QUERY_PAGE_SIZE
    ) {
      throw new Error(
        'Brand authority inventory scan exceeded maximum page ceiling'
      );
    }

    const matchingProducts = rawProducts.filter((product) =>
      matchesBrandAuthorityCategory(product, categorySlug)
    );

    if (matchingProducts.length > 0) {
      const hydratedProducts = await hydrateAndSanitizePublicProducts(
        supabase,
        merchantId,
        matchingProducts
      );
      inStockProducts.push(
        ...hydratedProducts.filter(isBrandAuthorityProductInStock)
      );
    }

    if (rawProducts.length < BRAND_AUTHORITY_QUERY_PAGE_SIZE) {
      break;
    }
    from += BRAND_AUTHORITY_QUERY_PAGE_SIZE;
  }

  return summarizeInventory(inStockProducts);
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
