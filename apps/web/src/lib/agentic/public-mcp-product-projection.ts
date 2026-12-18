import type { SupabaseClient } from '@supabase/supabase-js';
import { getPrimaryProductImage } from '@/lib/product-image';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';

export const PUBLIC_MCP_PRODUCT_SELECT =
  'id, name, slug, description, brand, category, price, compare_at_price, condition, images, canonical_url, has_variants, available_conditions, created_at, categories:category_id(id, name, slug), product_categories:product_categories(category_id, categories(id, name, slug))';

export const PUBLIC_MCP_PRODUCT_SELECT_INNER_CATEGORY =
  'id, name, slug, description, brand, category, price, compare_at_price, condition, images, canonical_url, has_variants, available_conditions, created_at, categories:category_id(id, name, slug), product_categories:product_categories!inner(category_id, categories(id, name, slug))';

const PUBLIC_MCP_CONDITION_FAMILIES: Record<string, readonly string[]> = {
  new: ['new'],
  used: ['used', 'uk_used'],
  open_box: ['open_box', 'refurbished'],
  refurbished: ['open_box', 'refurbished'],
};

export function expandPublicMcpConditionFilter(condition: string): string[] {
  const family = PUBLIC_MCP_CONDITION_FAMILIES[condition];
  return family ? [...family] : [condition];
}

export interface CanonicalMcpVariantProjection {
  id: string;
  label: string;
  price: number;
  in_stock: boolean;
  sku?: string;
  storage?: string;
  color?: string;
}

export interface CanonicalMcpInventory {
  inStock: boolean;
  hasVariants: boolean;
  variants: CanonicalMcpVariantProjection[];
}

interface RawEdgeProjectedVariant {
  id?: unknown;
  label?: unknown;
  price?: unknown;
  inStock?: unknown;
  sku?: unknown;
  storage?: unknown;
  color?: unknown;
}

interface RawEdgeProjectedProductRow {
  product_id?: unknown;
  projected?: {
    inStock?: unknown;
    has_variants?: unknown;
    variants?: unknown;
  } | null;
}

function parseProjectedVariants(raw: unknown): CanonicalMcpVariantProjection[] {
  if (!Array.isArray(raw)) return [];
  const variants: CanonicalMcpVariantProjection[] = [];
  for (const item of raw as RawEdgeProjectedVariant[]) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      typeof item.label !== 'string' ||
      typeof item.price !== 'number'
    ) {
      continue;
    }
    variants.push({
      id: item.id,
      label: item.label,
      price: item.price,
      in_stock: Boolean(item.inStock),
      ...(typeof item.sku === 'string' && item.sku ? { sku: item.sku } : {}),
      ...(typeof item.storage === 'string' && item.storage
        ? { storage: item.storage }
        : {}),
      ...(typeof item.color === 'string' && item.color
        ? { color: item.color }
        : {}),
    });
  }
  return variants;
}

export async function resolveCanonicalMcpInventory(
  supabase: SupabaseClient,
  merchantId: string,
  productIds: string[]
): Promise<
  { ok: true; byProductId: Map<string, CanonicalMcpInventory> } | { ok: false }
> {
  const uniqueIds = Array.from(new Set(productIds));
  if (uniqueIds.length === 0) {
    return { ok: true, byProductId: new Map() };
  }

  const { data, error } = await supabase.rpc(
    'project_edge_storefront_products',
    {
      p_merchant_id: merchantId,
      p_product_ids: uniqueIds,
    }
  );
  if (error || !Array.isArray(data)) {
    return { ok: false };
  }

  const byProductId = new Map<string, CanonicalMcpInventory>();
  for (const row of data as RawEdgeProjectedProductRow[]) {
    if (typeof row?.product_id !== 'string' || !row.projected) continue;
    byProductId.set(row.product_id, {
      inStock: Boolean(row.projected.inStock),
      hasVariants: Boolean(row.projected.has_variants),
      variants: parseProjectedVariants(row.projected.variants),
    });
  }
  return { ok: true, byProductId };
}

interface CategoryRef {
  id?: string | null;
  name?: string | null;
  slug?: string | null;
}

export interface PublicMcpProductRow {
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
  created_at?: string | null;
  categories?: CategoryRef | CategoryRef[] | null;
  product_categories?: Array<{
    category_id?: string | null;
    categories?: CategoryRef | CategoryRef[] | null;
  }> | null;
}

function getPrimaryCategory(
  categories: PublicMcpProductRow['categories']
): CategoryRef | null {
  if (!categories) return null;
  return Array.isArray(categories) ? (categories[0] ?? null) : categories;
}

function collectRowCategoryCandidates(row: PublicMcpProductRow): string[] {
  const values: string[] = [];
  if (row.category) values.push(row.category);

  const primary = getPrimaryCategory(row.categories);
  if (primary?.name) values.push(primary.name);
  if (primary?.slug) values.push(primary.slug);

  for (const link of row.product_categories ?? []) {
    const linked = Array.isArray(link.categories)
      ? link.categories
      : link.categories
        ? [link.categories]
        : [];
    for (const cat of linked) {
      if (cat?.name) values.push(cat.name);
      if (cat?.slug) values.push(cat.slug);
    }
  }
  return values;
}

export function escapePublicMcpIlike(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_');
}

export function sortPublicMcpBrowseRows(
  rows: PublicMcpProductRow[],
  sort: 'relevance' | 'price_asc' | 'price_desc' | 'newest'
): PublicMcpProductRow[] {
  if (sort === 'price_asc') return [...rows].sort((a, b) => a.price - b.price);
  if (sort === 'price_desc') return [...rows].sort((a, b) => b.price - a.price);
  return [...rows].sort((a, b) =>
    (b.created_at ?? '').localeCompare(a.created_at ?? '')
  );
}

export function matchesPublicMcpCategoryFilter(
  row: PublicMcpProductRow,
  categoryFilter: string
): boolean {
  const needle = categoryFilter.trim().toLowerCase();
  if (!needle) return true;
  return collectRowCategoryCandidates(row).some((candidate) =>
    candidate.toLowerCase().includes(needle)
  );
}

export async function resolvePublicMcpMatchingCategoryIds(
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
  if (error) return { categoryIds: [], error };

  const needle = categoryFilter.trim().toLowerCase();
  const rows = (data ?? []) as Array<{
    id: string;
    name?: string | null;
    slug?: string | null;
  }>;
  return {
    categoryIds: rows
      .filter(
        (cat) =>
          cat.name?.toLowerCase().includes(needle) ||
          cat.slug?.toLowerCase().includes(needle)
      )
      .map((cat) => cat.id),
    error: null,
  };
}

export function projectPublicMcpProduct(
  row: PublicMcpProductRow,
  baseUrl: string,
  currency: string,
  includeDescription: boolean,
  canonical: CanonicalMcpInventory
) {
  const primaryCategory = getPrimaryCategory(row.categories);
  const availability = {
    availability: canonical.inStock ? 'in_stock' : 'out_of_stock',
    is_purchasable: canonical.inStock,
  } as const;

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
    has_variants: canonical.hasVariants,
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
    ...(includeDescription && canonical.variants.length > 0
      ? { variants: canonical.variants }
      : {}),
  };
}
