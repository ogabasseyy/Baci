import {
  MERCHANT_AGENT_CONTRACT_VERSION,
  type ProductListItem,
  type ProductListOutput,
  type ProductTrackingMode,
} from '@baci/shared/contracts';
import { hasPermission } from '@/lib/api-auth';
import { sanitizeText } from '@/lib/sanitize-core';
import type { MerchantAgentAuthContext } from './auth-context';

export interface MerchantAgentInventoryRpcRow {
  productId: string;
  name: string;
  slug: string | null;
  status: string;
  price: number | string;
  stock: number | null;
  stockQuantity: number | null;
  manageStock: boolean;
  hasVariants: boolean;
  variantModel: 'legacy' | 'sku_matrix';
  inventoryTrackingPolicy: string;
  anchorVariantId: string | null;
  anchorPolicy: string | null;
  anchorUpdatedAt: string | null;
  updatedAt: string;
  trackingMode: ProductTrackingMode;
  stockScope: 'branch' | 'merchant_wide';
  availableStock: number | null;
  totalMerchantUnits: number | null;
}

export async function fetchMerchantAgentInventory(
  ctx: MerchantAgentAuthContext,
  productIds: string[],
  branchId: string | null
): Promise<Map<string, MerchantAgentInventoryRpcRow>> {
  const map = new Map<string, MerchantAgentInventoryRpcRow>();
  if (productIds.length === 0) return map;

  const { data, error } = await ctx.supabase.rpc(
    'get_merchant_agent_product_inventory',
    {
      p_merchant_id: ctx.merchantId,
      p_product_ids: productIds.slice(0, 100),
      p_branch_id: branchId,
    }
  );

  if (error) {
    throw new Error(`Inventory read failed: ${error.message}`);
  }

  const rows = (
    Array.isArray(data) ? data : []
  ) as MerchantAgentInventoryRpcRow[];
  for (const row of rows) {
    map.set(row.productId, row);
  }
  return map;
}

export async function hasActiveConditionOffer(
  ctx: MerchantAgentAuthContext,
  productId: string
): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from('product_offers')
    .select('id')
    .eq('product_id', productId)
    .eq('merchant_id', ctx.merchantId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new Error(`Condition offer lookup failed: ${error.message}`);
  }
  return Boolean(data);
}

function extractFirstImageUrl(images: unknown): string | null {
  if (!Array.isArray(images) || images.length === 0) return null;
  const first = images[0];
  if (typeof first === 'string') return first;
  if (first && typeof first === 'object' && 'url' in first) {
    const url = (first as { url?: unknown }).url;
    return typeof url === 'string' ? url : null;
  }
  return null;
}

function escapePostgrestIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function quotePostgrestFilterValue(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

export async function searchMerchantProducts(
  ctx: MerchantAgentAuthContext,
  input: {
    query?: string;
    lowStockOnly?: boolean;
    branchId?: string | null;
    limit?: number;
  }
): Promise<ProductListOutput> {
  if (!hasPermission(ctx.access, 'products', 'view')) {
    throw new Error('FORBIDDEN_PRODUCTS_VIEW');
  }

  let validBranchId: string | null = null;
  let branchName: string | null = null;
  if (input.branchId) {
    const { data: branch, error: branchError } = await ctx.supabase
      .from('branches')
      .select('id, name')
      .eq('id', input.branchId)
      .eq('merchant_id', ctx.merchantId)
      .maybeSingle();
    if (branchError) {
      throw new Error(`Branch lookup failed: ${branchError.message}`);
    }
    if (!branch) {
      throw new Error('BRANCH_NOT_FOUND');
    }
    validBranchId = branch.id;
    branchName = branch.name;
  }

  const requestedLimit = Math.min(Math.max(input.limit ?? 12, 1), 25);
  const canEditPrice = hasPermission(ctx.access, 'products', 'edit');
  const canEditStock =
    canEditPrice || hasPermission(ctx.access, 'products', 'manage_inventory');

  const searchFilter = input.query?.trim()
    ? sanitizeText(input.query, 80).trim()
    : '';
  const quotedSearch = searchFilter
    ? quotePostgrestFilterValue(
        `%${escapePostgrestIlikePattern(searchFilter)}%`
      )
    : null;

  const mapPageToItems = async (
    products: Array<{
      id: string;
      name: string;
      slug: string | null;
      sku: string | null;
      status: string | null;
      price: number | string | null;
      images: unknown;
      low_stock_threshold: number | null;
    }>
  ): Promise<ProductListItem[]> => {
    const invMap = await fetchMerchantAgentInventory(
      ctx,
      products.map((p) => p.id),
      validBranchId
    );
    return products.map((product) => {
      const inv = invMap.get(product.id);
      const hasInventoryRow = inv !== undefined;
      const hasVariants = Boolean(inv?.hasVariants);
      const variantModel = inv?.variantModel ?? 'legacy';
      const trackingMode: ProductTrackingMode = inv?.trackingMode ?? 'count';
      const requiresProductEditor =
        hasVariants || variantModel === 'sku_matrix';

      return {
        id: product.id,
        name: product.name,
        slug: product.slug ?? null,
        sku: product.sku ?? null,
        status: product.status ?? 'draft',
        price: Number(inv?.price ?? product.price ?? 0),
        currency: ctx.merchantMeta.currency,
        imageUrl: extractFirstImageUrl(product.images),
        hasVariants,
        variantModel,
        trackingMode,
        manageStock: inv?.manageStock ?? true,
        stockScope: inv?.stockScope ?? 'merchant_wide',
        availableStock: inv?.availableStock ?? null,
        totalMerchantUnits: inv?.totalMerchantUnits ?? null,
        lowStockThreshold: product.low_stock_threshold ?? 5,
        canQuickRestock:
          hasInventoryRow &&
          canEditStock &&
          !requiresProductEditor &&
          trackingMode === 'count',
        canQuickPriceEdit:
          hasInventoryRow && canEditPrice && !requiresProductEditor,
        requiresProductEditor,
      };
    });
  };

  let items: ProductListItem[] = [];
  if (input.lowStockOnly) {
    const { data: lowRows, error } = await ctx.supabase.rpc(
      'search_merchant_agent_low_stock_products',
      {
        p_merchant_id: ctx.merchantId,
        p_branch_id: validBranchId,
        p_query: searchFilter || null,
        p_limit: requestedLimit,
      }
    );
    if (error) {
      throw new Error(`Failed to search low stock products: ${error.message}`);
    }
    const rows = (Array.isArray(lowRows) ? lowRows : []) as Array<{
      productId: string;
      name: string;
      slug: string | null;
      sku: string | null;
      status: string | null;
      price: number | string | null;
      images: unknown;
      hasVariants: boolean;
      variantModel: 'legacy' | 'sku_matrix';
      trackingMode: ProductTrackingMode;
      manageStock: boolean;
      stockScope: 'branch' | 'merchant_wide';
      availableStock: number | null;
      totalMerchantUnits: number | null;
      lowStockThreshold: number | null;
    }>;
    items = rows.map((row) => {
      const requiresProductEditor =
        row.hasVariants || row.variantModel === 'sku_matrix';
      return {
        id: row.productId,
        name: row.name,
        slug: row.slug ?? null,
        sku: row.sku ?? null,
        status: row.status ?? 'draft',
        price: Number(row.price ?? 0),
        currency: ctx.merchantMeta.currency,
        imageUrl: extractFirstImageUrl(row.images),
        hasVariants: row.hasVariants,
        variantModel: row.variantModel,
        trackingMode: row.trackingMode,
        manageStock: row.manageStock,
        stockScope: row.stockScope,
        availableStock: row.availableStock,
        totalMerchantUnits: row.totalMerchantUnits,
        lowStockThreshold: row.lowStockThreshold ?? 5,
        canQuickRestock:
          canEditStock &&
          !requiresProductEditor &&
          row.trackingMode === 'count',
        canQuickPriceEdit: canEditPrice && !requiresProductEditor,
        requiresProductEditor,
      };
    });
  } else {
    let query = ctx.supabase
      .from('products')
      .select(
        'id, name, slug, sku, status, price, images, low_stock_threshold, updated_at'
      )
      .eq('merchant_id', ctx.merchantId)
      .neq('status', 'archived')
      .order('updated_at', { ascending: false })
      .limit(requestedLimit);
    if (quotedSearch) {
      query = query.or(`name.ilike.${quotedSearch},sku.ilike.${quotedSearch}`);
    }
    const { data: rows, error } = await query;
    if (error) throw new Error(`Failed to search products: ${error.message}`);
    items = await mapPageToItems(rows ?? []);
  }

  return {
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    scope: validBranchId ? 'branch' : 'merchant_wide',
    branchName,
    query: input.query?.trim() || null,
    lowStockOnly: Boolean(input.lowStockOnly),
    items,
  };
}
