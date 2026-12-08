import type { SupabaseClient } from '@supabase/supabase-js';
import type { CachedMerchant } from '@/lib/cached-data';
import { getPrimaryProductImage } from '@/lib/product-image';
import {
  coerceStorefrontManageStock,
  getStorefrontAgentAvailability,
} from '@/lib/storefront-agent-availability';
import {
  buildAgentPolicyUrls,
  buildAgentProductUrl,
  trimTrailingSlash,
} from '@/lib/storefront-agent-urls';
import { searchStorefrontProducts } from '@/lib/storefront-search';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import {
  type PublicMcpBrowseCategoriesArgs,
  type PublicMcpGetProductArgs,
  type PublicMcpGetStoreInfoArgs,
  type PublicMcpSearchProductsArgs,
  type PublicMcpToolName,
  publicMcpBrowseCategoriesArgsSchema,
  publicMcpGetProductArgsSchema,
  publicMcpGetStoreInfoArgsSchema,
  publicMcpSearchProductsArgsSchema,
} from '@/schemas/public-mcp-request';

const PUBLIC_PRODUCT_SELECT =
  'id, name, slug, description, brand, category, price, compare_at_price, condition, stock, stock_quantity, manage_stock, low_stock_threshold, images, canonical_url, has_variants, available_conditions, categories:category_id(name, slug)';

interface PublicProductRow {
  id: string;
  name: string;
  slug: string | null;
  description?: string | null;
  brand?: string | null;
  category?: string | null;
  price: number;
  compare_at_price?: number | null;
  condition?: string | null;
  stock?: number | null;
  stock_quantity?: number | null;
  manage_stock?: boolean | null;
  low_stock_threshold?: number | null;
  images?: Array<string | { url?: string | null }> | null;
  canonical_url?: string | null;
  has_variants?: boolean | null;
  available_conditions?: string[] | null;
  categories?:
    | { name?: string | null; slug?: string | null }
    | Array<{ name?: string | null; slug?: string | null }>
    | null;
}

export interface PublicMcpToolExecutionResult {
  isError?: boolean;
  payload: Record<string, unknown>;
}

function escapeIlikePattern(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_');
}

function getPrimaryCategory(
  categories: PublicProductRow['categories']
): { name?: string | null; slug?: string | null } | null {
  if (!categories) return null;
  return Array.isArray(categories) ? (categories[0] ?? null) : categories;
}

function matchesCategoryFilter(
  row: PublicProductRow,
  categoryFilter: string
): boolean {
  const needle = categoryFilter.trim().toLowerCase();
  const primaryCategory = getPrimaryCategory(row.categories);
  return [row.category, primaryCategory?.name, primaryCategory?.slug].some(
    (candidate) => candidate?.toLowerCase().includes(needle)
  );
}

function projectPublicProduct(
  row: PublicProductRow,
  baseUrl: string,
  currency: string,
  includeDescription: boolean
) {
  const primaryCategory = getPrimaryCategory(row.categories);
  const availability = getStorefrontAgentAvailability({
    manage_stock: coerceStorefrontManageStock(row.manage_stock),
    stock: row.stock,
    stock_quantity: row.stock_quantity,
    low_stock_threshold: row.low_stock_threshold,
  });

  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    brand: row.brand ?? null,
    category: primaryCategory?.name ?? row.category ?? null,
    price: row.price,
    compare_at_price: row.compare_at_price ?? null,
    currency,
    condition: row.condition ?? 'new',
    availability,
    has_variants: Boolean(row.has_variants),
    available_conditions: row.available_conditions ?? [],
    image: getPrimaryProductImage(row.images),
    url: buildAgentProductUrl({
      baseUrl,
      product: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        category: row.category,
        canonical_url: row.canonical_url,
        categories: primaryCategory,
      },
    }),
    ...(includeDescription ? { description: row.description ?? null } : {}),
  };
}

async function runSearchProducts(
  supabase: SupabaseClient,
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpSearchProductsArgs
): Promise<PublicMcpToolExecutionResult> {
  const currency = merchant.payout_currency || 'NGN';
  let rows: PublicProductRow[] = [];

  if (args.query) {
    const candidateLimit = args.category
      ? Math.min(args.limit * 3, 50)
      : args.limit;
    let rankedProductIds: string[] = [];
    try {
      const ranked = await searchStorefrontProducts({
        supabase,
        merchantId: merchant.id,
        query: args.query,
        filters: {
          brand: args.brand ?? null,
          condition: args.condition ?? null,
          minPrice: args.min_price ?? null,
          maxPrice: args.max_price ?? null,
        },
        sort: args.sort,
        limit: candidateLimit,
      });
      rankedProductIds = ranked.productIds;
    } catch {
      return { isError: true, payload: { error: 'Product search failed' } };
    }

    if (rankedProductIds.length > 0) {
      const { data, error } = await supabase
        .from('products')
        .select(PUBLIC_PRODUCT_SELECT)
        .eq('merchant_id', merchant.id)
        .eq('status', 'active')
        .in('id', rankedProductIds)
        .limit(candidateLimit);
      if (error) {
        return { isError: true, payload: { error: 'Product search failed' } };
      }
      const order = new Map(rankedProductIds.map((id, idx) => [id, idx]));
      rows = ((data ?? []) as PublicProductRow[]).sort(
        (a, b) =>
          (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(b.id) ?? Number.MAX_SAFE_INTEGER)
      );
      if (args.category) {
        const categoryFilter = args.category;
        rows = rows
          .filter((row) => matchesCategoryFilter(row, categoryFilter))
          .slice(0, args.limit);
      }
    }
  } else {
    let query = supabase
      .from('products')
      .select(PUBLIC_PRODUCT_SELECT)
      .eq('merchant_id', merchant.id)
      .eq('status', 'active');

    if (args.category) {
      query = query.ilike('category', `%${escapeIlikePattern(args.category)}%`);
    }
    if (args.brand) {
      query = query.ilike('brand', `%${escapeIlikePattern(args.brand)}%`);
    }
    if (args.condition) query = query.eq('condition', args.condition);
    if (args.min_price !== undefined)
      query = query.gte('price', args.min_price);
    if (args.max_price !== undefined)
      query = query.lte('price', args.max_price);

    if (args.sort === 'price_asc') {
      query = query.order('price', { ascending: true });
    } else if (args.sort === 'price_desc') {
      query = query.order('price', { ascending: false });
    } else {
      query = query.order('created_at', { ascending: false });
    }

    const { data, error } = await query.limit(args.limit);
    if (error) {
      return { isError: true, payload: { error: 'Product search failed' } };
    }
    rows = (data ?? []) as PublicProductRow[];
  }

  return {
    payload: {
      store: merchant.business_name,
      currency,
      count: rows.length,
      products: rows.map((row) =>
        projectPublicProduct(row, baseUrl, currency, false)
      ),
    },
  };
}

async function runGetProduct(
  supabase: SupabaseClient,
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpGetProductArgs
): Promise<PublicMcpToolExecutionResult> {
  let query = supabase
    .from('products')
    .select(PUBLIC_PRODUCT_SELECT)
    .eq('merchant_id', merchant.id)
    .eq('status', 'active');

  query = args.product_id
    ? query.eq('id', args.product_id)
    : query.eq('slug', args.slug ?? '');

  const { data, error } = await query.maybeSingle();
  if (error) {
    return { isError: true, payload: { error: 'Product lookup failed' } };
  }
  if (!data) {
    return { isError: true, payload: { error: 'Product not found' } };
  }

  const currency = merchant.payout_currency || 'NGN';
  return {
    payload: {
      store: merchant.business_name,
      product: projectPublicProduct(
        data as PublicProductRow,
        baseUrl,
        currency,
        true
      ),
    },
  };
}

async function runBrowseCategories(
  supabase: SupabaseClient,
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpBrowseCategoriesArgs
): Promise<PublicMcpToolExecutionResult> {
  const { data, error } = await supabase
    .from('categories')
    .select('id, name, slug, parent_id')
    .eq('merchant_id', merchant.id)
    .eq('is_active', true)
    .order('name', { ascending: true })
    .limit(args.limit);

  if (error) {
    return { isError: true, payload: { error: 'Category lookup failed' } };
  }

  const root = trimTrailingSlash(baseUrl);
  const categories = (
    (data ?? []) as Array<{
      id: string;
      name: string;
      slug: string;
      parent_id: string | null;
    }>
  ).map((category) => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
    parent_id: category.parent_id,
    url: `${root}/${encodeURIComponent(category.slug)}`,
  }));

  return {
    payload: {
      store: merchant.business_name,
      count: categories.length,
      categories,
    },
  };
}

function runGetStoreInfo(
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpGetStoreInfoArgs
): PublicMcpToolExecutionResult {
  const root = trimTrailingSlash(baseUrl);
  const trust = buildMerchantTrustProfile(merchant, root);
  const policyUrls = buildAgentPolicyUrls(root);

  const fullInfo = {
    general: {
      name: merchant.business_name,
      slug: merchant.slug,
      tagline: merchant.site_tagline ?? null,
      description: merchant.site_description ?? null,
      currency: merchant.payout_currency || 'NGN',
      url: root,
    },
    contact: {
      support_email: trust.supportEmail ?? null,
      support_phone: trust.supportPhone ?? null,
      whatsapp: trust.whatsappNumber ?? null,
      address: trust.businessAddress ?? null,
      hours: trust.customerServiceHours ?? null,
    },
    shipping: trust.shippingPolicy ?? null,
    returns: trust.returnPolicy ?? null,
    warranty: trust.warrantyPolicy ?? null,
    policies: {
      ...policyUrls,
      llms_txt: `${root}/llms.txt`,
      agent_commerce: `${root}/agent-commerce.json`,
      mcp_endpoint: `${root}/api/mcp`,
    },
  };

  return args.topic
    ? {
        payload: {
          store: merchant.business_name,
          topic: args.topic,
          data: fullInfo[args.topic],
        },
      }
    : { payload: fullInfo };
}

export async function executePublicStorefrontMcpTool({
  args,
  baseUrl,
  merchant,
  supabase,
  toolName,
}: {
  args: Record<string, unknown>;
  baseUrl: string;
  merchant: CachedMerchant;
  supabase: SupabaseClient;
  toolName: PublicMcpToolName;
}): Promise<
  | { ok: true; result: PublicMcpToolExecutionResult }
  | { ok: false; error: string }
> {
  if (toolName === 'search_products') {
    const parsed = publicMcpSearchProductsArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ||
          'Invalid search_products arguments',
      };
    }
    return {
      ok: true,
      result: await runSearchProducts(supabase, merchant, baseUrl, parsed.data),
    };
  }
  if (toolName === 'get_product') {
    const parsed = publicMcpGetProductArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message || 'Invalid get_product arguments',
      };
    }
    return {
      ok: true,
      result: await runGetProduct(supabase, merchant, baseUrl, parsed.data),
    };
  }
  if (toolName === 'browse_categories') {
    const parsed = publicMcpBrowseCategoriesArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ||
          'Invalid browse_categories arguments',
      };
    }
    return {
      ok: true,
      result: await runBrowseCategories(
        supabase,
        merchant,
        baseUrl,
        parsed.data
      ),
    };
  }
  const parsed = publicMcpGetStoreInfoArgsSchema.safeParse(args);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message || 'Invalid get_store_info arguments',
    };
  }
  return { ok: true, result: runGetStoreInfo(merchant, baseUrl, parsed.data) };
}
