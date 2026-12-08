import type { SupabaseClient } from '@supabase/supabase-js';
import type { CachedMerchant } from '@/lib/cached-data';
import { searchStorefrontProducts } from '@/lib/storefront-search';
import type { PublicMcpSearchProductsArgs } from '@/schemas/public-mcp-request';
import {
  escapePublicMcpIlike,
  matchesPublicMcpCategoryFilter,
  PUBLIC_MCP_PRODUCT_SELECT,
  PUBLIC_MCP_PRODUCT_SELECT_INNER_CATEGORY,
  type PublicMcpProductRow,
  projectPublicMcpProduct,
  sortPublicMcpBrowseRows,
} from './public-mcp-product-projection';

const RANKED_SEARCH_PAGE_SIZE = 100;
const MAX_RANKED_SEARCH_CANDIDATES = 200;

export interface PublicMcpSearchOutcome {
  isError?: boolean;
  payload: Record<string, unknown>;
}

function applyCommonFilters<T>(query: T, args: PublicMcpSearchProductsArgs): T {
  let builder = query as {
    eq: (col: string, val: unknown) => typeof builder;
    gte: (col: string, val: number) => typeof builder;
    ilike: (col: string, val: string) => typeof builder;
    lte: (col: string, val: number) => typeof builder;
    order: (col: string, opts: { ascending: boolean }) => typeof builder;
  };
  if (args.brand) {
    builder = builder.ilike('brand', `%${escapePublicMcpIlike(args.brand)}%`);
  }
  if (args.condition) {
    builder = builder.eq('condition', args.condition);
  }
  if (args.min_price !== undefined) {
    builder = builder.gte('price', args.min_price);
  }
  if (args.max_price !== undefined) {
    builder = builder.lte('price', args.max_price);
  }
  if (args.sort === 'price_asc') {
    builder = builder.order('price', { ascending: true });
  } else if (args.sort === 'price_desc') {
    builder = builder.order('price', { ascending: false });
  } else {
    builder = builder.order('created_at', { ascending: false });
  }
  return builder as T;
}

async function resolveMatchingCategoryIds(
  supabase: SupabaseClient,
  merchantId: string,
  categoryFilter: string
): Promise<{ categoryIds: string[]; error: unknown | null }> {
  const { data, error } = await supabase
    .from('categories')
    .select('id, name, slug')
    .eq('merchant_id', merchantId)
    .eq('is_active', true)
    .limit(200);

  if (error) {
    return { categoryIds: [], error };
  }

  const needle = categoryFilter.trim().toLowerCase();
  const categoryIds = (
    (data ?? []) as Array<{
      id: string;
      name?: string | null;
      slug?: string | null;
    }>
  )
    .filter(
      (cat) =>
        cat.name?.toLowerCase().includes(needle) ||
        cat.slug?.toLowerCase().includes(needle)
    )
    .map((cat) => cat.id);

  return { categoryIds, error: null };
}

interface SearchQueryRowsResult {
  error: boolean;
  rows: PublicMcpProductRow[];
  scannedCandidates?: number;
  truncated?: boolean;
}

async function searchWithQuery(
  supabase: SupabaseClient,
  merchantId: string,
  args: PublicMcpSearchProductsArgs
): Promise<SearchQueryRowsResult> {
  const categoryFilter = args.category;
  const pageSize = categoryFilter ? RANKED_SEARCH_PAGE_SIZE : args.limit;
  const matchedRows: PublicMcpProductRow[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  let scannedCandidates = 0;

  while (
    matchedRows.length < args.limit &&
    offset < total &&
    offset < MAX_RANKED_SEARCH_CANDIDATES
  ) {
    const requestLimit = Math.min(
      pageSize,
      MAX_RANKED_SEARCH_CANDIDATES - offset
    );
    let rankedProductIds: string[] = [];
    try {
      const ranked = await searchStorefrontProducts({
        supabase,
        merchantId,
        query: args.query ?? '',
        filters: {
          brand: args.brand ?? null,
          condition: args.condition ?? null,
          minPrice: args.min_price ?? null,
          maxPrice: args.max_price ?? null,
        },
        sort: args.sort,
        limit: requestLimit,
        offset,
      });
      rankedProductIds = ranked.productIds;
      total = ranked.count;
    } catch {
      return { error: true, rows: [] };
    }

    if (rankedProductIds.length === 0) break;
    scannedCandidates += rankedProductIds.length;

    const { data, error } = await supabase
      .from('products')
      .select(PUBLIC_MCP_PRODUCT_SELECT)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .in('id', rankedProductIds)
      .limit(rankedProductIds.length);
    if (error) {
      return { error: true, rows: [] };
    }

    const order = new Map(rankedProductIds.map((id, idx) => [id, idx]));
    const orderedPage = ((data ?? []) as PublicMcpProductRow[]).sort(
      (a, b) =>
        (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    );
    const filteredPage = categoryFilter
      ? orderedPage.filter((row) =>
          matchesPublicMcpCategoryFilter(row, categoryFilter)
        )
      : orderedPage;

    for (const row of filteredPage) {
      if (matchedRows.length < args.limit) {
        matchedRows.push(row);
      }
    }

    offset += requestLimit;
    if (!categoryFilter) break;
  }

  const truncated = Boolean(
    categoryFilter &&
      matchedRows.length < args.limit &&
      Number.isFinite(total) &&
      total > offset &&
      offset >= MAX_RANKED_SEARCH_CANDIDATES
  );

  return {
    error: false,
    rows: matchedRows,
    ...(truncated ? { truncated: true, scannedCandidates } : {}),
  };
}

async function browseWithoutQuery(
  supabase: SupabaseClient,
  merchantId: string,
  args: PublicMcpSearchProductsArgs
): Promise<SearchQueryRowsResult> {
  if (!args.category) {
    const query = applyCommonFilters(
      supabase
        .from('products')
        .select(PUBLIC_MCP_PRODUCT_SELECT)
        .eq('merchant_id', merchantId)
        .eq('status', 'active'),
      args
    );
    const { data, error } = await query.limit(args.limit);
    return error
      ? { error: true, rows: [] }
      : { error: false, rows: (data ?? []) as PublicMcpProductRow[] };
  }

  const { categoryIds, error: catError } = await resolveMatchingCategoryIds(
    supabase,
    merchantId,
    args.category
  );
  if (catError) return { error: true, rows: [] };

  const deduped = new Map<string, PublicMcpProductRow>();
  const addRows = (items: PublicMcpProductRow[]) => {
    for (const row of items) {
      if (!deduped.has(row.id)) deduped.set(row.id, row);
    }
  };

  if (categoryIds.length > 0) {
    const primaryRes = await applyCommonFilters(
      supabase
        .from('products')
        .select(PUBLIC_MCP_PRODUCT_SELECT)
        .eq('merchant_id', merchantId)
        .eq('status', 'active')
        .in('category_id', categoryIds),
      args
    ).limit(args.limit);
    if (primaryRes.error) return { error: true, rows: [] };
    addRows((primaryRes.data ?? []) as PublicMcpProductRow[]);

    const junctionRes = await applyCommonFilters(
      supabase
        .from('products')
        .select(PUBLIC_MCP_PRODUCT_SELECT_INNER_CATEGORY)
        .eq('merchant_id', merchantId)
        .eq('status', 'active')
        .in('product_categories.category_id', categoryIds),
      args
    ).limit(args.limit);
    if (junctionRes.error) return { error: true, rows: [] };
    addRows((junctionRes.data ?? []) as PublicMcpProductRow[]);
  }

  const legacyRes = await applyCommonFilters(
    supabase
      .from('products')
      .select(PUBLIC_MCP_PRODUCT_SELECT)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .ilike('category', `%${escapePublicMcpIlike(args.category)}%`),
    args
  ).limit(args.limit);
  if (legacyRes.error) return { error: true, rows: [] };
  addRows((legacyRes.data ?? []) as PublicMcpProductRow[]);

  return {
    error: false,
    rows: sortPublicMcpBrowseRows(
      Array.from(deduped.values()),
      args.sort
    ).slice(0, args.limit),
  };
}

export async function runPublicMcpSearchProducts(
  supabase: SupabaseClient,
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpSearchProductsArgs
): Promise<PublicMcpSearchOutcome> {
  const currency = merchant.payout_currency || 'NGN';
  const result = args.query
    ? await searchWithQuery(supabase, merchant.id, args)
    : await browseWithoutQuery(supabase, merchant.id, args);

  if (result.error) {
    return { isError: true, payload: { error: 'Product search failed' } };
  }

  return {
    payload: {
      store: merchant.business_name,
      currency,
      count: result.rows.length,
      products: result.rows.map((row) =>
        projectPublicMcpProduct(row, baseUrl, currency, false)
      ),
      ...(result.truncated
        ? {
            truncated: true,
            scanned_candidates: result.scannedCandidates,
          }
        : {}),
    },
  };
}
