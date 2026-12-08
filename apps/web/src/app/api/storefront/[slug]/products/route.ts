import { createClient as createStaticClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { type NextRequest, NextResponse } from 'next/server';
import type { RawStorefrontProductRow } from '@/app/api/storefront/products/storefront-products-route-data';
import { STOREFRONT_CACHE } from '@/config/storefront-cache';
import { getSupabaseAnonKey, getSupabaseUrl } from '@/env';
import { buildRouteRateLimitHeaders } from '@/lib/rate-limit-headers';
import {
  coerceStorefrontManageStock,
  getStorefrontAgentAvailability,
} from '@/lib/storefront-agent-availability';
import { buildStorefrontProductListingDescription } from '@/lib/storefront-product-listing-description';
import {
  STOREFRONT_PRODUCTS_COMPACT_SELECT,
  STOREFRONT_PRODUCTS_SELECT,
} from '@/lib/storefront-products-select';
import { withMerchantSlugAliasFallback } from '@/lib/with-merchant-slug-alias-fallback';
import { storefrontProductsQuerySchema } from '@/schemas/storefront-products-query';
import { storefrontProductsRouteParamsSchema } from '@/schemas/storefront-products-route-params';

const storefrontProductsQueryParamKeys =
  storefrontProductsQuerySchema.keyof().options;

// Extract primary image URL from mixed format (string[] or {url}[])
function extractPrimaryImage(images: unknown): string {
  if (!Array.isArray(images) || images.length === 0) return '';
  const first = images[0];
  if (typeof first === 'string') return first;
  if (first && typeof first === 'object' && 'url' in first)
    return (first as { url: string }).url || '';
  return '';
}

function getStorefrontProductsQueryParams(searchParams: URLSearchParams) {
  return Object.fromEntries(
    storefrontProductsQueryParamKeys.map((key) => [
      key,
      searchParams.get(key) ?? undefined,
    ])
  );
}

function getJoinedCategoryName(product: Record<string, unknown>) {
  const directCategory = product.categories;
  if (
    directCategory &&
    typeof directCategory === 'object' &&
    !Array.isArray(directCategory) &&
    'name' in directCategory &&
    typeof directCategory.name === 'string' &&
    directCategory.name.trim()
  ) {
    return directCategory.name;
  }

  const relationCategories = product.product_categories;
  if (!Array.isArray(relationCategories)) {
    return null;
  }

  for (const relation of relationCategories) {
    if (
      !relation ||
      typeof relation !== 'object' ||
      !('categories' in relation)
    ) {
      continue;
    }

    const category = relation.categories;
    if (
      category &&
      typeof category === 'object' &&
      'name' in category &&
      typeof category.name === 'string' &&
      category.name.trim()
    ) {
      return category.name;
    }
  }

  return null;
}

// Map database product to API response format function
function mapProduct(p: Record<string, unknown>) {
  const primaryImage = extractPrimaryImage(p.images);
  const category =
    getJoinedCategoryName(p) ||
    (typeof p.category === 'string' && p.category.trim()
      ? p.category
      : 'General');
  const manageStock = coerceStorefrontManageStock(
    p.manage_stock as boolean | null | undefined
  );
  const agentAvailability = getStorefrontAgentAvailability({
    manage_stock: manageStock,
    stock: p.stock as number | string | null | undefined,
    stock_quantity: p.stock_quantity as number | string | null | undefined,
    low_stock_threshold: p.low_stock_threshold as
      | number
      | string
      | null
      | undefined,
  });

  return {
    id: p.id,
    name: p.name,
    description: buildStorefrontProductListingDescription({
      brand: typeof p.brand === 'string' ? p.brand : null,
      category,
      description: typeof p.description === 'string' ? p.description : null,
      name: typeof p.name === 'string' ? p.name : null,
    }),
    price: p.price,
    compare_at_price: p.compare_at_price,
    image: primaryImage,
    imageLarge: primaryImage,
    imageHint: p.image_hint,
    category,
    brand: p.brand,
    status: p.status || 'active',
    has_variants: p.has_variants,
    variant_model: p.variant_model,
    available_conditions: Array.isArray(p.available_conditions)
      ? p.available_conditions.filter(
          (condition): condition is string => typeof condition === 'string'
        )
      : [],
    has_condition_offers:
      typeof p.has_condition_offers === 'boolean'
        ? p.has_condition_offers
        : false,
    slug: p.slug,
    sku: p.sku,
    manage_stock: manageStock,
    availability: agentAvailability.availability,
    inventory_policy: agentAvailability.inventory_policy,
    is_purchasable: agentAvailability.is_purchasable,
    quantity_available: agentAvailability.quantity_available,
    stock: agentAvailability.stock,
    low_stock_threshold: p.low_stock_threshold,
    color: p.color || '',
    condition: p.condition || 'new',
  };
}

// Cached function to get merchant ID from slug
const getMerchantIdBySlug = unstable_cache(
  async (slug: string) => {
    const supabase = createStaticClient(getSupabaseUrl(), getSupabaseAnonKey());

    // Alias-aware: after a "Change store URL" rename, stale clients still call
    // /api/storefront/{oldSlug}/products with the retired slug in the PATH — which
    // the proxy can't rewrite the way it corrects a query param — so resolve it
    // through merchant_slug_aliases instead of 404ing. A live slug always wins.
    const { data, error } = await withMerchantSlugAliasFallback(slug, (s) =>
      supabase.from('merchants').select('id').eq('slug', s).maybeSingle()
    );

    if (error) {
      return null;
    }
    return data?.id ?? null;
  },
  ['merchant-slug-id-lookup'], // Changed key to force cache invalidation
  { revalidate: 60, tags: ['merchant-slug'] }
);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const rateLimitHeaders = buildRouteRateLimitHeaders('/api/storefront');

  try {
    const parsedParams = storefrontProductsRouteParamsSchema.safeParse(
      await params
    );

    if (!parsedParams.success) {
      return NextResponse.json(
        {
          error: 'Invalid route parameters',
          code: 'INVALID_PARAMS',
          details: parsedParams.error.flatten(),
        },
        { status: 400, headers: rateLimitHeaders }
      );
    }

    const { slug } = parsedParams.data;
    const parsedQuery = storefrontProductsQuerySchema.safeParse(
      getStorefrontProductsQueryParams(request.nextUrl.searchParams)
    );

    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          error: 'Invalid query parameters',
          code: 'INVALID_QUERY',
          details: parsedQuery.error.flatten(),
        },
        { status: 400, headers: rateLimitHeaders }
      );
    }

    // 1. Resolve slug to merchant_id
    const merchantId = await getMerchantIdBySlug(slug);

    if (!merchantId) {
      return NextResponse.json(
        { error: `Store not found for slug: ${slug}` },
        { status: 404, headers: rateLimitHeaders }
      );
    }

    // 2. Fetch products for this merchant
    // We use a fresh client here to ensure we get latest data if cache is stale
    const supabase = createStaticClient(getSupabaseUrl(), getSupabaseAnonKey());
    const selectColumns: string =
      parsedQuery.data.compact === false
        ? STOREFRONT_PRODUCTS_SELECT
        : STOREFRONT_PRODUCTS_COMPACT_SELECT;

    let productQuery = supabase
      .from('products')
      .select(selectColumns)
      .eq('merchant_id', merchantId)
      .eq('status', 'active');

    if (parsedQuery.data.has_images) {
      productQuery = productQuery.not('images->0', 'is', null);
    }

    productQuery = productQuery.order('created_at', { ascending: false });

    if (parsedQuery.data.limit !== undefined) {
      productQuery = productQuery.limit(parsedQuery.data.limit);
    }

    const { data: products, error } = (await productQuery) as {
      data: RawStorefrontProductRow[] | null;
      error: unknown;
    };

    if (error) {
      console.error(
        '[API] Product fetch error for merchant:',
        merchantId,
        error
      );
      throw error;
    }

    const mappedProducts = (products || []).map(mapProduct);

    return NextResponse.json(
      { products: mappedProducts },
      {
        headers: {
          'Cache-Control': `public, s-maxage=${STOREFRONT_CACHE.productsSMaxAge}, stale-while-revalidate=${STOREFRONT_CACHE.productsStaleWhileRevalidate}`,
          ...rateLimitHeaders,
        },
      }
    );
  } catch (error) {
    console.error('Error in GET /api/storefront/[slug]/products:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: rateLimitHeaders }
    );
  }
}
