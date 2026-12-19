import {
  emptySearchRefinements,
  getRefinedSearchArgs,
  readRefinedSearchRows,
} from '@baci/shared/lib';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CHAT_PRODUCT_PROJECTION } from '@/ai/chat-product-projection';
import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  type AgenticChatTenant,
  resolveAgenticChatTenant,
} from '@/lib/agentic/agentic-chat-tenant';
import { sanitizeSearchQuery } from '@/lib/sanitize-core';
import { searchStorefrontProducts } from '@/lib/storefront-search';
import { createPublicClient } from '@/lib/supabase/public';
import { readChatCatalogInventory } from './chat-catalog-inventory';
import type {
  GetProductDetailsParams,
  GetRecommendationsParams,
  SearchProductsParams,
} from './chat-tools';

const TOOL_PROJECTION = `${CHAT_PRODUCT_PROJECTION},product_key_specs(sim_type)`;
type ChatToolSupabaseClient = Pick<SupabaseClient, 'from' | 'rpc'>;

async function resolveChatCatalogTenant(): Promise<AgenticChatTenant | null> {
  return await resolveAgenticChatTenant();
}

function createChatCatalogSupabaseClient(
  signal?: AbortSignal
): ChatToolSupabaseClient {
  return createPublicClient({
    clientInfo: 'baci-chat-catalog',
    ...(signal ? { signal } : {}),
  });
}

// ============================================
// SEARCH PRODUCTS
// ============================================

function buildChatSearchText(params: SearchProductsParams): string {
  return [params.query, params.category]
    .filter((value): value is string => Boolean(value?.trim()))
    .map((value) => sanitizeSearchQuery(value).trim())
    .filter(Boolean)
    .join(' ');
}

function orderProductsByRankedIds<T extends { id: string }>(
  products: T[],
  rankedIds: string[]
): T[] {
  const order = new Map(rankedIds.map((id, index) => [id, index] as const));
  return [...products].sort(
    (a, b) =>
      (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(b.id) ?? Number.MAX_SAFE_INTEGER)
  );
}

export async function handleSearchProducts(
  params: SearchProductsParams,
  resolvedTenant?: Pick<AgenticChatTenant, 'merchantId'>,
  signal?: AbortSignal,
  priceSource: 'parent-price' | 'ranked-option-price' = 'parent-price'
): Promise<{ products: ChatProductResult[]; total: number }> {
  const tenant = resolvedTenant ?? (await resolveChatCatalogTenant());
  if (!tenant) return { products: [], total: 0 };

  const supabase = createChatCatalogSupabaseClient(signal);
  const merchantId = tenant.merchantId;
  const searchText = buildChatSearchText(params);
  // The option-aware search RPC requires a searchable operand. A
  // parent-only price scan cannot establish an affordable variant.
  if (
    priceSource === 'ranked-option-price' &&
    !/[\p{L}\p{N}]/u.test(searchText)
  )
    throw new Error(
      'Specify a product or category to search available options'
    );
  let ranked: Pick<
    Awaited<ReturnType<typeof searchStorefrontProducts>>,
    'productIds' | 'count'
  > | null = null;

  if (searchText) {
    try {
      const { maxPrice, minPrice } = params;
      if (
        priceSource === 'ranked-option-price' &&
        (maxPrice !== undefined || minPrice !== undefined)
      ) {
        const { data, error } = await supabase.rpc(
          'search_storefront_products_refined',
          getRefinedSearchArgs(
            merchantId,
            searchText,
            { ...emptySearchRefinements(), maxPrice, minPrice },
            10
          )
        );
        if (error) throw error;
        const matches = readRefinedSearchRows(data);
        ranked = {
          productIds: matches.map(({ productId }) => productId),
          count: matches[0]?.total ?? 0,
        };
      } else {
        ranked = await searchStorefrontProducts({
          supabase,
          filters: { maxPrice: maxPrice ?? null, minPrice: minPrice ?? null },
          limit: 10,
          merchantId,
          query: searchText,
        });
      }
    } catch (error) {
      console.error('[Chat Tools] Search ranking error:', error);
      throw new Error('Catalog search temporarily unavailable');
    }
  }

  let query = supabase
    .from('products')
    .select(TOOL_PROJECTION)
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .order('price', { ascending: false })
    .limit(10);

  if (ranked) {
    if (ranked.productIds.length === 0) {
      return { products: [], total: ranked.count };
    }
    query = query.in('id', ranked.productIds);
  }

  // Phone shopping rechecks the matching option on the product page. The
  // parent price can be higher or lower than the ranked variant/offer price.
  if (priceSource === 'parent-price') {
    if (params.maxPrice !== undefined) {
      query = query.lte('price', params.maxPrice);
    }
    if (params.minPrice !== undefined) {
      query = query.gte('price', params.minPrice);
    }
  }

  const { data, error, count } = await query;

  if (error) {
    console.error('[Chat Tools] Search error:', error);
    throw new Error('Catalog search temporarily unavailable');
  }

  const mappedProducts = await readChatCatalogInventory(
    supabase,
    merchantId,
    data ?? []
  );
  const products = ranked
    ? orderProductsByRankedIds(mappedProducts, ranked.productIds)
    : mappedProducts;

  return { products, total: ranked?.count ?? (count || products.length) };
}

// ============================================
// GET PRODUCT DETAILS
// ============================================

export async function handleGetProductDetails(
  params: GetProductDetailsParams,
  resolvedTenant?: Pick<AgenticChatTenant, 'merchantId'>,
  signal?: AbortSignal,
  onFailure: 'throw' | 'null' = 'null'
): Promise<ChatProductResult | null> {
  const tenant = resolvedTenant ?? (await resolveChatCatalogTenant());
  if (!tenant) return null;

  const supabase = createChatCatalogSupabaseClient(signal);
  const merchantId = tenant.merchantId;

  try {
    const { data, error } = await supabase
      .from('products')
      .select(TOOL_PROJECTION)
      .eq('id', params.productId)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;
    const [item] = await readChatCatalogInventory(supabase, merchantId, [data]);
    return item ?? null;
  } catch {
    // Legacy tool callers accept null. Interactive recovery must distinguish
    // a withdrawn listing from an outage so that support remains available.
    if (onFailure === 'throw')
      throw new Error('Catalog detail temporarily unavailable');
    return null;
  }
}

// ============================================
// GET RECOMMENDATIONS
// ============================================

export async function handleGetRecommendations(
  params: GetRecommendationsParams,
  resolvedTenant?: Pick<AgenticChatTenant, 'merchantId'>,
  signal?: AbortSignal,
  onFailure: 'throw' | 'empty' = 'empty'
): Promise<ChatProductResult[]> {
  const tenant = resolvedTenant ?? (await resolveChatCatalogTenant());
  if (!tenant) return [];

  const supabase = createChatCatalogSupabaseClient(signal);
  const merchantId = tenant.merchantId;

  try {
    // First get the source product
    const { data: sourceProduct, error: sourceError } = await supabase
      .from('products')
      .select('id, name, price, category, brand')
      .eq('id', params.productId)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .maybeSingle();

    if (sourceError) throw sourceError;
    if (!sourceProduct) return [];

    let query = supabase
      .from('products')
      .select(TOOL_PROJECTION)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .neq('id', params.productId)
      .limit(3);

    if (params.type === 'upsell') {
      // Same category, higher price (10-50% more)
      query = query
        .eq('category', sourceProduct.category)
        .gt('price', sourceProduct.price * 1.1)
        .lt('price', sourceProduct.price * 1.5)
        .order('price', { ascending: true });
    } else if (params.type === 'cross_sell') {
      // Complementary categories
      const complementaryCategories = getComplementaryCategories(
        sourceProduct.category
      );
      query = query
        .in('category', complementaryCategories)
        .order('price', { ascending: false });
    } else {
      // Accessories - same brand, lower price
      query = query
        .eq('brand', sourceProduct.brand)
        .lt('price', sourceProduct.price * 0.3)
        .order('price', { ascending: false });
    }

    const { data, error: recError } = await query;

    if (recError) throw recError;

    return await readChatCatalogInventory(supabase, merchantId, data ?? []);
  } catch {
    // Missing products are valid empty results. An incomplete read must
    // never be presented to the recovery planner as verified inventory.
    if (onFailure === 'throw')
      throw new Error('Catalog recommendations temporarily unavailable');
    return [];
  }
}

// Helper: Get complementary categories
function getComplementaryCategories(category: string | null): string[] {
  const categoryPairs: Record<string, string[]> = {
    Smartphones: ['Accessories', 'Tablets', 'Wearables'],
    Laptops: ['Accessories', 'Monitors', 'Keyboards'],
    Gaming: ['Accessories', 'Monitors', 'Headphones'],
    Tablets: ['Accessories', 'Keyboards', 'Styluses'],
    Audio: ['Accessories', 'Smartphones', 'Wearables'],
  };

  return categoryPairs[category || ''] || ['Accessories'];
}
